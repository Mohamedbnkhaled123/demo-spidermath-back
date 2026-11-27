import { Types } from 'mongoose';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { deviceWhitelistCache } from '../../../config/cache.config';
import { NotificationFactory } from '../../../common/factories/notification.factory';
import { UserModel, IApprovedDevice, IUserDocument } from '../../../models/user.model';
import { SubscriptionModel } from '../../../models/subscription.model';
import { notificationDispatchService } from '../../gamification-alerts/services/notification-dispatch.service';
import { PresenceTrackerService } from '../../parent-portal/services/presence-tracker.service';
import { getSuperAdminId } from '../../../common/utils/admin-lookup.util';
import { buildActiveSubscriptionFilter } from '../../../common/utils/academic-access.util';
import { DeviceDecisionDto } from '../dto/device-decision.dto';
import { generateAuthToken, serializeAuthUserPayload } from './auth-token-oauth.helper';

export class DeviceSecurityService {
  /**
   * Records a pending additive device request for a student and dispatches an instant admin notification.
   * Shared by both Google OAuth login and Student Code login.
   */
  public async registerPendingDeviceAndNotifyAdmin(params: {
    user: IUserDocument;
    deviceUuid: string;
    deviceType: string;
    browserInfo: string;
    ipAddress?: string;
    notificationBrowserInfo?: string;
    setAccountLockPending: boolean;
    swallowAdminNotifyError?: boolean;
  }): Promise<void> {
    const {
      user,
      deviceUuid,
      deviceType,
      browserInfo,
      ipAddress,
      notificationBrowserInfo,
      setAccountLockPending,
      swallowAdminNotifyError = false
    } = params;

    const pendingDeviceReq = {
      device_uuid: deviceUuid,
      device_type: deviceType,
      browser_info: browserInfo,
      ip_address: ipAddress,
      requested_at: new Date(),
      status: 'PENDING' as const
    };

    if (setAccountLockPending) {
      user.pending_device_req = pendingDeviceReq;
      user.account_lock_status = 'PENDING_DEVICE_APPROVAL';
      await user.save();
    } else {
      await UserModel.findByIdAndUpdate(user._id, {
        $set: { pending_device_req: pendingDeviceReq }
      });
    }

    const notifyAdmin = async () => {
      const superAdminId = await getSuperAdminId();
      if (superAdminId) {
        const alert = NotificationFactory.createAdminDeviceApprovalAlert({
          adminId: superAdminId,
          studentId: user._id,
          studentName: user.full_name,
          studentCode: user.student_code,
          deviceType,
          browserInfo: notificationBrowserInfo || browserInfo
        });
        await notificationDispatchService.dispatchOne(alert);
      }
    };

    if (swallowAdminNotifyError) {
      try {
        await notifyAdmin();
      } catch (alertErr) {
        console.warn('[DeviceSecurityService] Failed to notify admin on pending device:', alertErr);
      }
    } else {
      await notifyAdmin();
    }
  }

  /**
   * Fetches all pending device authorization requests for Super Admin review.
   */
  public async getPendingDeviceRequests() {
    return UserModel.find({
      'pending_device_req.status': 'PENDING'
    })
      .select(
        'full_name student_code phone parent_phone curriculum grade_level approved_devices pending_device_req createdAt'
      )
      .lean();
  }

  /**
   * Super Admin Additive Device Decision (APPROVE or REJECT).
   */
  public async decideDeviceRequest(studentId: string, dto: DeviceDecisionDto) {
    const user = await UserModel.findById(studentId);
    if (!user) {
      throw new AppError('Student not found', 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    }

    if (!user.pending_device_req || user.pending_device_req.status !== 'PENDING') {
      throw new AppError(
        'No pending device request found for this student',
        400,
        ERROR_CODES.BAD_REQUEST_400
      );
    }

    const pending = user.pending_device_req;

    if (dto.action === 'APPROVE') {
      const newApprovedDevice: IApprovedDevice = {
        device_uuid: pending.device_uuid,
        device_type: pending.device_type,
        browser_info: pending.browser_info,
        ip_address: pending.ip_address,
        approved_at: new Date()
      };

      await UserModel.findByIdAndUpdate(studentId, {
        $push: { approved_devices: newApprovedDevice },
        $set: {
          'pending_device_req.status': 'APPROVED',
          account_lock_status: 'ACTIVE'
        }
      });

      deviceWhitelistCache.delete(`device_whitelist:${studentId}`);

      const alert = NotificationFactory.createDeviceApprovedAlert({
        recipientId: user._id,
        deviceType: pending.device_type
      });
      await notificationDispatchService.dispatchOne(alert);

      return {
        success: true,
        action: 'APPROVED',
        studentId,
        approvedDeviceUuid: pending.device_uuid,
        message: 'Device approved additively. Both devices are now fully active.'
      };
    }

    await UserModel.findByIdAndUpdate(studentId, {
      $set: {
        'pending_device_req.status': 'REJECTED',
        account_lock_status: 'ACTIVE'
      }
    });

    deviceWhitelistCache.delete(`device_whitelist:${studentId}`);

    return {
      success: true,
      action: 'REJECTED',
      studentId,
      rejectedDeviceUuid: pending.device_uuid,
      message: 'Device request rejected.'
    };
  }

  /**
   * Super Admin Approved Device Revocation.
   */
  public async revokeStudentDevice(studentId: string, deviceUuid: string) {
    const cleanUuid = (deviceUuid || '').trim();
    if (!cleanUuid) {
      throw new AppError('Device UUID is required', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const updated = await UserModel.findByIdAndUpdate(
      studentId,
      { $pull: { approved_devices: { device_uuid: cleanUuid } } },
      { new: true }
    )
      .select('full_name student_code approved_devices')
      .lean();

    if (!updated) {
      throw new AppError('Student not found', 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    }

    deviceWhitelistCache.delete(`device_whitelist:${studentId}`);

    return {
      success: true,
      studentId,
      revokedDeviceUuid: cleanUuid,
      approvedDevices: updated.approved_devices || []
    };
  }

  /**
   * Super Admin Bulk Approved Device Reset.
   */
  public async revokeAllStudentDevices(studentId: string) {
    const updated = await UserModel.findByIdAndUpdate(
      studentId,
      { $set: { approved_devices: [] } },
      { new: true }
    )
      .select('full_name student_code approved_devices')
      .lean();

    if (!updated) {
      throw new AppError('Student not found', 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    }

    deviceWhitelistCache.delete(`device_whitelist:${studentId}`);

    return {
      success: true,
      studentId,
      approvedDevices: []
    };
  }

  /**
   * Fetches all registered users/students from Atlas for Super Admin overview.
   * Strictly filters out SUPER_ADMIN, ADMIN, and TEACHER accounts.
   */
  public async getAllStudents() {
    const students = await UserModel.find({
      role: { $nin: ['SUPER_ADMIN', 'ADMIN', 'TEACHER'] }
    })
      .select(
        'full_name student_code email phone parent_phone curriculum grade_level academic_term country avatar_url approved_devices total_xp has_active_subscription account_lock_status role is_profile_completed is_leaderboard_hidden is_archived archived_at graduation_status graduated_from_grade graduated_at createdAt last_seen_at'
      )
      .sort({ createdAt: -1 })
      .lean();

    const studentIds = students.map((s) => s._id);
    const activeSubs = await SubscriptionModel.find({
      ...buildActiveSubscriptionFilter(),
      student_id: { $in: studentIds }
    })
      .select('student_id')
      .lean();

    const activeSet = new Set(activeSubs.map((sub) => sub.student_id.toString()));

    return students.map((s) => {
      const studentIdStr = s._id.toString();
      const presence = PresenceTrackerService.resolvePresenceWithLastSeen(
        studentIdStr,
        s.last_seen_at
      );

      return {
        ...s,
        avatarUrl: s.avatar_url,
        avatar_url: s.avatar_url,
        academic_term: s.academic_term || null,
        academicTerm: s.academic_term || null,
        country: s.country || 'EG',
        is_archived: !!s.is_archived,
        isArchived: !!s.is_archived,
        archived_at: s.archived_at || null,
        graduation_status: s.graduation_status || 'ACTIVE',
        graduated_from_grade: s.graduated_from_grade || null,
        graduated_at: s.graduated_at || null,
        has_active_subscription: activeSet.has(studentIdStr) || !!s.has_active_subscription,
        last_seen_at: presence.lastSeenAt,
        lastSeenAt: presence.lastSeenAt,
        is_online: presence.isOnline,
        isOnline: presence.isOnline
      };
    });
  }

  /**
   * Resolves the exact target student for a device-status poll and checks approval strictly
   * for that student so another approved student sharing the browser UUID is never matched.
   */
  public async checkDeviceStatusForTarget(params: {
    studentId?: string;
    studentCode?: string;
    authenticatedStudentId?: string;
    deviceUuid?: string;
  }) {
    const deviceUuid = (params.deviceUuid || '').trim();
    const explicitStudentId = (params.studentId || '').trim();
    const explicitStudentCode = (params.studentCode || '').trim().toUpperCase();

    if (explicitStudentId && Types.ObjectId.isValid(explicitStudentId)) {
      return this.checkDeviceStatus(explicitStudentId, deviceUuid);
    }

    if (explicitStudentCode) {
      const targetByCode = await UserModel.findOne({ student_code: explicitStudentCode });
      if (!targetByCode) {
        throw new AppError('Student not found', 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
      }
      return this.checkDeviceStatus(targetByCode._id.toString(), deviceUuid);
    }

    if (params.authenticatedStudentId) {
      return this.checkDeviceStatus(params.authenticatedStudentId, deviceUuid);
    }

    if (deviceUuid) {
      const pendingStudent = await UserModel.findOne({
        'pending_device_req.device_uuid': deviceUuid,
        'pending_device_req.status': 'PENDING'
      }).sort({ 'pending_device_req.requested_at': -1 });

      if (pendingStudent) {
        return this.checkDeviceStatus(pendingStudent._id.toString(), deviceUuid);
      }

      const recentReqStudent = await UserModel.findOne({
        'pending_device_req.device_uuid': deviceUuid
      }).sort({ 'pending_device_req.requested_at': -1 });

      if (recentReqStudent) {
        return this.checkDeviceStatus(recentReqStudent._id.toString(), deviceUuid);
      }

      const approvedStudent = await UserModel.findOne({
        'approved_devices.device_uuid': deviceUuid
      });

      if (approvedStudent) {
        return this.checkDeviceStatus(approvedStudent._id.toString(), deviceUuid);
      }
    }

    return {
      isApproved: false,
      status: 'PENDING',
      message: 'الجهاز قيد انتظار موافقة المهندسة هبة عبدالوهاب.'
    };
  }

  /**
   * Checks whether a specific device UUID is approved for the student.
   */
  public async checkDeviceStatus(studentId: string, deviceUuid: string) {
    const user = await UserModel.findById(studentId);
    if (!user) {
      throw new AppError('Student not found', 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    }

    const isApproved = (user.approved_devices || []).some(
      (d: IApprovedDevice) => d.device_uuid === deviceUuid
    );

    const pendingStatus =
      user.pending_device_req?.device_uuid === deviceUuid
        ? user.pending_device_req.status
        : isApproved
          ? 'APPROVED'
          : 'NONE';

    if (isApproved) {
      deviceWhitelistCache.set(
        `device_whitelist:${user._id}`,
        new Set(user.approved_devices.map((d) => d.device_uuid))
      );

      const token = generateAuthToken({
        sub: user._id.toString(),
        role: user.role,
        deviceUuid,
        studentCode: user.student_code
      });

      return {
        isApproved: true,
        status: 'APPROVED',
        token,
        user: serializeAuthUserPayload(user, { variant: 'device_status', stringIds: true })
      };
    }

    return {
      isApproved: false,
      status: pendingStatus,
      deviceUuid,
      message:
        pendingStatus === 'REJECTED'
          ? 'تم رفض هذا الجهاز من قبل المعلمة.'
          : 'الجهاز قيد انتظار موافقة المهندسة هبة عبدالوهاب.'
    };
  }
}

export const deviceSecurityService = new DeviceSecurityService();
