import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { AppError } from '../common/utils/app-error.util';
import { ERROR_CODES } from '../common/constants/error-codes.constant';
import { ROLES } from '../common/constants/roles.constant';
import { deviceWhitelistCache } from '../config/cache.config';
import { UserModel } from '../models/user.model';
import { NotificationFactory } from '../common/factories/notification.factory';
import { notificationDispatchService } from '../modules/gamification-alerts/services/notification-dispatch.service';

/**
 * Additive Device Lock Guard Middleware
 * Validates X-Device-UUID header against student's approved_devices[] via LRUCache (5-minute TTL).
 * If unrecognized, returns HTTP 423 Locked (DEVICE_PENDING_APPROVAL_423) with { existingDevicesActive: true }.
 * Preserves active sessions on existing devices without eviction.
 */
export async function deviceLockGuard(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    // Demo Mode: bypass single-device lock so visitors on any device can freely test the demo student account.
    if (process.env.DEMO_DISABLE_DEVICE_LOCK !== 'false') {
      const headerUuid = req.header('X-Device-UUID')?.trim();
      req.deviceUuid = headerUuid && headerUuid.length >= 16 ? headerUuid : 'demo-device-uuid-0000000000000001';
      return next();
    }

    // Super Admin and Parent roles bypass student device lock
    if (req.user && req.user.role !== ROLES.STUDENT) {
      return next();
    }

    const deviceUuid = req.header('X-Device-UUID')?.trim();
    if (!deviceUuid || deviceUuid.length < 16) {
      return next(
        new AppError('Missing or malformed X-Device-UUID header', 400, ERROR_CODES.INVALID_DEVICE_HEADER_400)
      );
    }

    req.deviceUuid = deviceUuid;

    const studentId = req.user?.sub;
    if (!studentId) {
      return next(
        new AppError('Unauthorized: Missing user authentication context', 401, ERROR_CODES.UNAUTHORIZED_401)
      );
    }

    const cacheKey = `device_whitelist:${studentId}`;
    let whitelistSet = deviceWhitelistCache.get(cacheKey);

    if (!whitelistSet) {
      const student = await UserModel.findById(studentId)
        .select('approved_devices.device_uuid account_lock_status')
        .lean();

      if (!student) {
        return next(new AppError('Student account not found', 404, ERROR_CODES.STUDENT_NOT_FOUND_404));
      }

      if (student.account_lock_status === 'SUSPENDED') {
        return next(
          new AppError('Account is suspended. Contact Eng. Heba Abdel-Wahab.', 423, ERROR_CODES.ACCOUNT_SUSPENDED_423)
        );
      }

      // Cache all approved devices for the student (never locks out 2nd approved device)
      whitelistSet = new Set<string>((student.approved_devices || []).map((d: { device_uuid: string }) => d.device_uuid));
      deviceWhitelistCache.set(cacheKey, whitelistSet, 30 * 60 * 1000);
    }

    if (whitelistSet.has(deviceUuid)) {
      return next();
    }

    // Device not found in student's approved list -> Automatically persist pending_device_req in DB so it appears in Admin Dashboard
    const deviceType = req.header('User-Agent')?.includes('Mobile') ? 'Mobile Device' : 'Desktop Browser';
    const browserInfo = req.header('User-Agent') || 'Web Browser';
    const updatedStudent = await UserModel.findByIdAndUpdate(
      studentId,
      {
        $set: {
          pending_device_req: {
            device_uuid: deviceUuid,
            device_type: deviceType,
            browser_info: browserInfo,
            ip_address: req.ip || req.socket.remoteAddress || '127.0.0.1',
            requested_at: new Date(),
            status: 'PENDING'
          }
        }
      },
      { new: true }
    )
      .select('full_name student_code')
      .lean();

    try {
      const superAdmin = await UserModel.findOne({ role: ROLES.SUPER_ADMIN }).select('_id').lean();
      if (superAdmin && updatedStudent) {
        await notificationDispatchService.dispatchOne(
          NotificationFactory.createAdminDeviceApprovalAlert({
            adminId: superAdmin._id as Types.ObjectId,
            studentId: new Types.ObjectId(studentId),
            studentName: updatedStudent.full_name || 'طالب',
            studentCode: updatedStudent.student_code,
            deviceType,
            browserInfo: browserInfo.slice(0, 80)
          })
        );
      }
    } catch (alertErr) {
      console.warn('[deviceLockGuard] Failed to notify admin on pending device:', alertErr);
    }

    return next(
      new AppError(
        'جهاز جديد بانتظار اعتماد م/ هبة عبدالوهاب (الجهاز غير مسجل في قائمة أجهزتك المعتمدة)',
        423,
        ERROR_CODES.DEVICE_PENDING_APPROVAL_423,
        {
          deviceUuid,
          accountLockStatus: 'PENDING_DEVICE_APPROVAL',
          existingDevicesActive: true,
          supportWhatsapp: '01012345678'
        }
      )
    );
  } catch (error) {
    next(error);
  }
}
