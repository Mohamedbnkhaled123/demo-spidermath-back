import { Types } from 'mongoose';
import {
  NotificationModel,
  INotification,
  INotificationDocument
} from '../../../models/notification.model';
import { UserModel } from '../../../models/user.model';
import { SubscriptionModel } from '../../../models/subscription.model';
import { ROLES } from '../../../common/constants/roles.constant';
import { getCompatibleCurriculumsForQuery } from '../../../common/constants/curriculum-hierarchy.constant';
import { buildActiveSubscriptionFilter } from '../../../common/utils/academic-access.util';
import { webPushService, IWebPushPayload } from './web-push.service';

export interface IContentNotificationTarget {
  unitPackageId?: Types.ObjectId | string | null;
  isFree?: boolean;
  curriculum?: string | null;
  gradeLevel?: string | null;
  limit?: number;
}

/**
 * Resolves eligible student recipient IDs for newly published unit/grade content (lectures or assessments).
 * For paid unit-bound content: returns actively subscribed students.
 * For free or unit-independent content: returns non-archived students matching the compatible curriculum + grade track.
 */
export async function resolveContentNotificationRecipients(
  target: IContentNotificationTarget
): Promise<Types.ObjectId[]> {
  if (target.unitPackageId && !target.isFree) {
    const activeSubs = await SubscriptionModel.find(
      buildActiveSubscriptionFilter({ unitPackageId: target.unitPackageId })
    )
      .select('student_id')
      .lean();
    return activeSubs.map((s) => s.student_id as Types.ObjectId);
  }

  const compatibleCurrs = getCompatibleCurriculumsForQuery(target.curriculum, target.gradeLevel);
  const students = await UserModel.find({
    role: ROLES.STUDENT,
    is_archived: { $ne: true },
    grade_level: target.gradeLevel,
    curriculum: { $in: compatibleCurrs }
  })
    .select('_id')
    .limit(target.limit ?? 500)
    .lean();

  return students.map((s) => s._id as Types.ObjectId);
}

export type NotificationCreatePayload = Omit<INotification, 'created_at'> & {
  created_at?: Date;
};

function buildPushPayload(
  notif: NotificationCreatePayload,
  notificationId?: Types.ObjectId | string
): IWebPushPayload {
  return {
    title: notif.title_ar || notif.title_en || 'منصة سبايدر ماث',
    body: notif.body_ar || notif.body_en || 'لديك إشعار جديد في منصة سبايدر ماث',
    url: notif.action_url || '/',
    tag: notificationId ? `spider-${notificationId.toString()}` : `spider-${notif.alert_category}`,
    category: notif.alert_category,
    notificationId: notificationId ? notificationId.toString() : undefined
  };
}

/**
 * Centralized Notification Dispatcher
 * Persists notifications in MongoDB AND awaits bounded real-time Web Push delivery
 * so serverless environments (Vercel) never terminate before push delivery completes.
 */
export class NotificationDispatchService {
  public async dispatchOne(
    payload: NotificationCreatePayload
  ): Promise<INotificationDocument | null> {
    const saved = await NotificationModel.create(payload);

    try {
      await webPushService.sendToUser(
        payload.recipient_id,
        buildPushPayload(payload, (saved as any)?._id)
      );
    } catch (pushErr) {
      console.warn('[NotificationDispatchService] Single push failed silently:', pushErr);
    }

    return saved;
  }

  public async dispatchMany(
    payloads: NotificationCreatePayload[]
  ): Promise<number> {
    if (!payloads.length) {
      return 0;
    }

    const inserted = await NotificationModel.insertMany(payloads, { ordered: false });

    try {
      const sample = payloads[0]!;
      const recipientIds = payloads.map((p) => p.recipient_id);
      await webPushService.sendToUsers(recipientIds, buildPushPayload(sample));
    } catch (pushErr) {
      console.warn('[NotificationDispatchService] Bulk push failed silently:', pushErr);
    }

    return inserted.length;
  }
}

export const notificationDispatchService = new NotificationDispatchService();
