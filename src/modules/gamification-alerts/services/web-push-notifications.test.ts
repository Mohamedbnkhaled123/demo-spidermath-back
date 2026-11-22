import assert from 'node:assert/strict';
import { Types } from 'mongoose';
import { NotificationFactory } from '../../../common/factories/notification.factory';
import { ROLES } from '../../../common/constants/roles.constant';
import { NotificationModel } from '../../../models/notification.model';
import { PushSubscriptionModel } from '../../../models/push-subscription.model';
import { notificationDispatchService } from './notification-dispatch.service';
import { webPushService } from './web-push.service';

async function runWebPushNotificationTests(): Promise<void> {
  console.log('Running Web Push & Notification Dispatch Tests...');

  const studentId = new Types.ObjectId();
  const adminId = new Types.ObjectId();
  const unitId = new Types.ObjectId();
  const assessmentId = new Types.ObjectId();

  // 1. Verify broken /dashboard route is fixed to /student
  const deviceApproved = NotificationFactory.createDeviceApprovedAlert({
    recipientId: studentId,
    deviceType: 'Mobile Device'
  });
  assert.equal(deviceApproved.action_url, '/student', 'Device approved notification must route to /student, not /dashboard');
  assert.equal(deviceApproved.recipient_role, ROLES.STUDENT);

  // 2. Verify all newly wired factory builders
  const unitAlert = NotificationFactory.createUnitActivatedAlert({
    recipientId: studentId,
    unitId,
    unitTitleAr: 'الوحدة الأولى',
    unitTitleEn: 'Unit 1'
  });
  assert.equal(unitAlert.alert_category, 'STUDENT_UNIT_ACTIVATED');
  assert.equal(unitAlert.action_url, `/student/units/${unitId.toString()}`);

  const lectureAlert = NotificationFactory.createNewLectureAlert({
    recipientId: studentId,
    unitId,
    lectureTitleAr: 'محاضرة النهايات',
    lectureTitleEn: 'Limits Lecture',
    unitTitleAr: 'الوحدة الأولى'
  });
  assert.equal(lectureAlert.alert_category, 'STUDENT_NEW_LECTURE');
  assert.equal(lectureAlert.action_url, `/student/units/${unitId.toString()}`);

  const asmAlert = NotificationFactory.createNewAssessmentAlert({
    recipientId: studentId,
    assessmentId,
    titleAr: 'واجب الجبر',
    titleEn: 'Algebra HW',
    assessmentType: 'HOMEWORK'
  });
  assert.equal(asmAlert.alert_category, 'STUDENT_NEW_ASSESSMENT');
  assert.equal(asmAlert.action_url, `/student/assessments/${assessmentId.toString()}`);

  const leadAlert = NotificationFactory.createAdminNewLeadAlert({
    adminId,
    studentName: 'أحمد خالد',
    phone: '01012345678',
    gradeLevel: 'SEC_3',
    scorePct: 85
  });
  assert.equal(leadAlert.alert_category, 'ADMIN_NEW_LEAD_INSTANT');
  assert.equal(leadAlert.action_url, '/admin/leads');

  // 3. Verify WebPushService subscription validation & endpoint upsert isolation
  const origFindOneAndUpdate = PushSubscriptionModel.findOneAndUpdate;
  const origDeleteMany = PushSubscriptionModel.deleteMany;
  const origNotifCreate = NotificationModel.create;
  const origSendToUser = webPushService.sendToUser.bind(webPushService);

  try {
    let savedFilter: any = null;
    let savedUpdate: any = null;
    (PushSubscriptionModel as any).findOneAndUpdate = async (filter: any, update: any) => {
      savedFilter = filter;
      savedUpdate = update;
      return { ...filter, ...update.$set };
    };

    const subRes = await webPushService.saveSubscription(
      studentId.toString(),
      ROLES.STUDENT,
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/sample-endpoint-token',
        keys: { p256dh: 'p256dh-sample-key', auth: 'auth-sample-key' }
      },
      'Chrome Mobile'
    );
    assert.equal(subRes.subscribed, true);
    assert.equal(savedFilter.endpoint, 'https://fcm.googleapis.com/fcm/send/sample-endpoint-token');
    assert.equal(savedUpdate.$set.user_id.toString(), studentId.toString());

    // Invalid endpoint rejected with 400
    await assert.rejects(
      () =>
        webPushService.saveSubscription(studentId.toString(), ROLES.STUDENT, {
          endpoint: 'ftp://invalid.endpoint',
          keys: { p256dh: 'k', auth: 'a' }
        }),
      (err: any) => err?.statusCode === 400
    );

    let removedFilter: any = null;
    (PushSubscriptionModel as any).deleteMany = async (filter: any) => {
      removedFilter = filter;
      return { deletedCount: 1 };
    };
    const delRes = await webPushService.removeSubscription(
      studentId.toString(),
      'https://fcm.googleapis.com/fcm/send/sample-endpoint-token'
    );
    assert.equal(delRes.deletedCount, 1);
    assert.equal(removedFilter.endpoint, 'https://fcm.googleapis.com/fcm/send/sample-endpoint-token');

    // 4. Verify NotificationDispatchService persists to MongoDB AND triggers real-time Web Push
    const createdNotifId = new Types.ObjectId();
    let pushedRecipient: string | null = null;
    let pushedPayload: any = null;

    (NotificationModel as any).create = async (doc: any) => ({ ...doc, _id: createdNotifId });
    (webPushService as any).sendToUser = async (uid: any, payload: any) => {
      pushedRecipient = uid.toString();
      pushedPayload = payload;
      return { attempted: 1, sent: 1, failed: 0, pruned: 0 };
    };

    await notificationDispatchService.dispatchOne(unitAlert);
    assert.equal(pushedRecipient, studentId.toString());
    assert.equal(pushedPayload.title, unitAlert.title_ar);
    assert.equal(pushedPayload.url, unitAlert.action_url);
    assert.equal(pushedPayload.notificationId, createdNotifId.toString());

    console.log('ALL WEB PUSH & NOTIFICATION DISPATCH TESTS PASSED!');
  } finally {
    (PushSubscriptionModel as any).findOneAndUpdate = origFindOneAndUpdate;
    (PushSubscriptionModel as any).deleteMany = origDeleteMany;
    (NotificationModel as any).create = origNotifCreate;
    (webPushService as any).sendToUser = origSendToUser;
  }
}

runWebPushNotificationTests().catch((err) => {
  console.error('Web Push notification tests failed:', err);
  process.exit(1);
});
