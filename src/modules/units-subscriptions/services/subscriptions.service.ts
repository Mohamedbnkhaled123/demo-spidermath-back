import mongoose, { Types } from 'mongoose';
import {
  SubscriptionModel,
  SubscriptionStatus,
  assertValidSubscriptionTransition
} from '../../../models/subscription.model';
import { UnitPackageModel } from '../../../models/unit-package.model';
import { UserModel } from '../../../models/user.model';
import { CmsConfigModel } from '../../../models/cms-config.model';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { generateSubscriptionRequestWhatsAppLink } from '../../../common/utils/whatsapp-link.util';
import {
  assertStudentTrackCompatibleOrSubscribed,
  buildActiveSubscriptionFilter
} from '../../../common/utils/academic-access.util';
import { NotificationFactory } from '../../../common/factories/notification.factory';
import { notificationDispatchService } from '../../gamification-alerts/services/notification-dispatch.service';
import { ActivateSubscriptionDto } from '../dto/subscription.dto';

export class SubscriptionsService {
  /**
   * Generates pre-filled WhatsApp subscription request link.
   */
  public async generateWhatsAppRequestLink(studentId: string, unitPackageId: string) {
    if (!Types.ObjectId.isValid(unitPackageId)) {
      throw new AppError('Invalid unitPackageId format', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const [student, unit, cms] = await Promise.all([
      UserModel.findById(studentId).lean(),
      UnitPackageModel.findById(unitPackageId).lean(),
      CmsConfigModel.findOne({ singleton_key: 'MAIN_SITE_CONFIG' }).lean()
    ]);

    if (!student) {
      throw new AppError('Student profile not found', 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    }
    if (!unit) {
      throw new AppError('Unit package not found', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    // Academic Integrity Check: Unit Curriculum & Grade Level MUST be compatible with Student Profile
    if (student.role === 'STUDENT') {
      await assertStudentTrackCompatibleOrSubscribed({
        student,
        studentId,
        targetCurriculum: unit.curriculum,
        targetGradeLevel: unit.grade_level,
        allowActiveSubscriptionBypass: false,
        statusCode: 400,
        errorCode: ERROR_CODES.BAD_REQUEST_400,
        errorMessage: `لا يمكن تفعيل هذه الوحدة لأنها مخصصة لـ (${unit.curriculum} - ${unit.grade_level}) بينما الطالب مسجل في (${student.curriculum} - ${student.grade_level}).`
      });
    }


    const teacherPhone = cms?.contact_channels?.subscription_whatsapp || '+201000000001';

    const whatsappUrl = generateSubscriptionRequestWhatsAppLink({
      teacherPhone,
      studentName: student.full_name,
      studentCode: student.student_code,
      curriculum: unit.curriculum,
      gradeLevel: unit.grade_level,
      academicTerm: unit.academic_term,
      unitTitle: unit.title_ar
    });

    return {
      whatsappUrl,
      studentCode: student.student_code,
      unitTitle: unit.title_ar,
      priceEgp: unit.price_egp
    };
  }

  /**
   * Super Admin: One-Click Subscription Activation.
   */
  public async activateSubscription(adminId: string, dto: ActivateSubscriptionDto | any) {
    const sId = dto.studentId || dto.student_id;
    const sCode = dto.studentCode || dto.student_code;
    const uId = dto.unitPackageId || dto.unit_package_id || dto.unitId || dto.unit_id;

    let student = null;
    if (sId && Types.ObjectId.isValid(sId)) {
      student = await UserModel.findById(sId);
    }
    if (!student && (sCode || sId)) {
      const code = (sCode || sId).toString().trim();
      student = await UserModel.findOne({ student_code: code });
    }

    if (!student) {
      throw new AppError('Student not found for subscription activation', 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    }

    let unit = null;
    if (uId && Types.ObjectId.isValid(uId)) {
      unit = await UnitPackageModel.findById(uId);
    }
    if (!unit && uId) {
      unit = await UnitPackageModel.findOne({
        $or: [
          { unit_code: uId.toString().trim() },
          { title_ar: uId.toString().trim() }
        ]
      });
    }

    if (!unit) {
      throw new AppError('Unit package not found', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    // Strict Academic Integrity Check: Prevent activating units from another curriculum or grade level
    if (student.role === 'STUDENT') {
      await assertStudentTrackCompatibleOrSubscribed({
        student,
        studentId: student._id,
        targetCurriculum: unit.curriculum,
        targetGradeLevel: unit.grade_level,
        allowActiveSubscriptionBypass: false,
        statusCode: 400,
        errorCode: ERROR_CODES.BAD_REQUEST_400,
        errorMessage: `لا يمكن تفعيل هذه الوحدة (${unit.curriculum} - ${unit.grade_level}) لطالب مسجل في (${student.curriculum || ''} - ${student.grade_level}).`
      });
    }

    // Mark student as having active subscription via atomic update at line 125 below

    const validityDays = dto.validityDays || unit.validity_days || 90;
    const expiresAt = new Date(Date.now() + validityDays * 24 * 60 * 60 * 1000);
    const pricePaid = (dto.pricePaidEgp !== undefined ? dto.pricePaidEgp : dto.price_paid_egp) ?? unit.price_egp;
    const accessScope = dto.accessScope || dto.access_scope || 'FULL';

    const subscription = await SubscriptionModel.findOneAndUpdate(
      { student_id: student._id, unit_package_id: unit._id },
      {
        $set: {
          student_code: student.student_code || 'PENDING',
          curriculum: unit.curriculum,
          grade_level: unit.grade_level,
          academic_term: unit.academic_term,
          subscription_status: 'ACTIVE',
          access_scope: accessScope,
          price_paid_egp: pricePaid,
          activated_by: adminId,
          activated_at: new Date(),
          expires_at: expiresAt,
          expiry_warning_sent: false,
          freeze_reason: null,
          frozen_at: null,
          frozen_days_remaining: 0
        }
      },
      { upsert: true, new: true, runValidators: true }
    );

    // Update student's active subscription flag
    await UserModel.findByIdAndUpdate(student._id, {
      $set: { has_active_subscription: true }
    });

    // Notify student immediately (DB + Web Push) that their unit subscription is active
    if (mongoose.connection.readyState === 1) {
      try {
        await notificationDispatchService.dispatchOne(
          NotificationFactory.createUnitActivatedAlert({
            recipientId: student._id as Types.ObjectId,
            unitId: unit._id,
            unitTitleAr: unit.title_ar,
            unitTitleEn: unit.title_en
          })
        );
      } catch (notifyErr) {
        console.warn('[SubscriptionsService] Failed to notify student on unit activation:', notifyErr);
      }
    }

    return subscription;
  }

  /**
   * Super Admin: Fetches all unit subscriptions for a specific student.
   */
  public async getStudentSubscriptions(studentId: string) {
    if (!Types.ObjectId.isValid(studentId)) {
      throw new AppError('Invalid studentId format', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const subscriptions = await SubscriptionModel.find({ student_id: new Types.ObjectId(studentId) })
      .populate('unit_package_id', 'title_ar title_en curriculum grade_level academic_term price_egp is_published')
      .sort({ createdAt: -1 })
      .lean();

    return subscriptions.map((sub: any) => ({
      _id: sub._id,
      id: sub._id,
      studentId: sub.student_id,
      unitPackageId: sub.unit_package_id?._id || sub.unit_package_id,
      unitTitleAr: sub.unit_package_id?.title_ar || sub.title_ar || 'وحدة دراسية',
      unitTitleEn: sub.unit_package_id?.title_en || sub.title_en || 'Study Unit',
      curriculum: sub.curriculum || sub.unit_package_id?.curriculum,
      gradeLevel: sub.grade_level || sub.unit_package_id?.grade_level,
      academicTerm: sub.academic_term || sub.unit_package_id?.academic_term,
      subscriptionStatus: sub.subscription_status,
      accessScope: sub.access_scope || 'FULL',
      pricePaidEgp: sub.price_paid_egp,
      expiresAt: sub.expires_at,
      isExpired: sub.expires_at ? new Date(sub.expires_at) < new Date() : false,
      activatedAt: sub.activated_at,
      createdAt: sub.createdAt
    }));
  }

  /**
   * Super Admin: Revokes / cancels a student's subscription to a specific unit.
   */
  public async revokeSubscription(params: {
    studentId?: string;
    unitId?: string;
    subscriptionId?: string;
    reason?: string;
  }) {
    const { studentId, unitId, subscriptionId, reason } = params;

    let subscription = null;
    if (subscriptionId && Types.ObjectId.isValid(subscriptionId)) {
      subscription = await SubscriptionModel.findById(subscriptionId);
    }

    if (!subscription && studentId && unitId && Types.ObjectId.isValid(studentId) && Types.ObjectId.isValid(unitId)) {
      subscription = await SubscriptionModel.findOne({
        student_id: new Types.ObjectId(studentId),
        unit_package_id: new Types.ObjectId(unitId),
        subscription_status: { $in: ['ACTIVE', 'FROZEN'] }
      }).sort({ createdAt: -1 });

      if (!subscription) {
        subscription = await SubscriptionModel.findOne({
          student_id: new Types.ObjectId(studentId),
          unit_package_id: new Types.ObjectId(unitId)
        }).sort({ createdAt: -1 });
      }
    }

    if (!subscription) {
      throw new AppError('Subscription record not found for revocation', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    subscription.subscription_status = 'CANCELLED';
    subscription.expires_at = new Date();
    subscription.freeze_reason = reason || 'إلغاء اشتراك الوحدة بواسطة الإدارة';
    await subscription.save();

    // Recalculate remaining active subscriptions for student
    const remainingActive = await SubscriptionModel.countDocuments(
      buildActiveSubscriptionFilter({ studentId: subscription.student_id })
    );

    await UserModel.findByIdAndUpdate(subscription.student_id, {
      $set: { has_active_subscription: remainingActive > 0 }
    });

    return {
      success: true,
      subscription,
      remainingActiveCount: remainingActive,
      hasActiveSubscription: remainingActive > 0
    };
  }

  /**
   * Super Admin: Updates subscription status enforcing the Subscription State Pattern.
   */
  public async updateSubscriptionStatus(subscriptionId: string, nextStatus: SubscriptionStatus, freezeReason?: string) {
    if (!Types.ObjectId.isValid(subscriptionId)) {
      throw new AppError('Invalid subscriptionId format', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    let subscription = await SubscriptionModel.findById(subscriptionId);
    if (!subscription) {
      const studentSubs = await SubscriptionModel.find({
        student_id: new Types.ObjectId(subscriptionId)
      }).sort({ createdAt: -1 });
      if (studentSubs && studentSubs.length > 0) {
        subscription = studentSubs.find((s: any) => s.subscription_status === 'ACTIVE' || s.subscription_status === 'FROZEN') || studentSubs[0] || null;
      }
    }
    if (!subscription) {
      throw new AppError('Subscription record not found', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    // Enforce State Pattern (ACTIVE <-> FROZEN, ACTIVE -> EXPIRED, ANY -> CANCELLED)
    assertValidSubscriptionTransition(subscription.subscription_status, nextStatus);

    // Handle Freezing
    if (nextStatus === 'FROZEN') {
      const daysRemaining = Math.max(
        0,
        Math.ceil((subscription.expires_at.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      );
      subscription.frozen_days_remaining = daysRemaining;
      subscription.frozen_at = new Date();
      subscription.freeze_reason = freezeReason || 'Frozen by Eng. Heba Abdel-Wahab';
    }

    // Handle Unfreezing (Restoring Active State)
    if (subscription.subscription_status === 'FROZEN' && nextStatus === 'ACTIVE') {
      const remainingDays = subscription.frozen_days_remaining || 0;
      subscription.expires_at = new Date(Date.now() + remainingDays * 24 * 60 * 60 * 1000);
      subscription.frozen_days_remaining = 0;
      subscription.frozen_at = null;
      subscription.freeze_reason = null;
    }

    subscription.subscription_status = nextStatus;
    await subscription.save();

    // Check if student still has any remaining active subscriptions
    const remainingActiveCount = await SubscriptionModel.countDocuments({
      student_id: subscription.student_id,
      subscription_status: 'ACTIVE',
      expires_at: { $gt: new Date() }
    });

    await UserModel.findByIdAndUpdate(subscription.student_id, {
      $set: { has_active_subscription: remainingActiveCount > 0 }
    });

    return subscription;
  }
}

export const subscriptionsService = new SubscriptionsService();
