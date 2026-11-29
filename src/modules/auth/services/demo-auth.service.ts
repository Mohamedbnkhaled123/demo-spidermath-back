import { Types } from 'mongoose';
import { z } from 'zod';
import { ROLES } from '../../../common/constants/roles.constant';
import { UserModel, IUserDocument } from '../../../models/user.model';
import { SubscriptionModel } from '../../../models/subscription.model';
import { CounterModel } from '../../../models/counter.model';
import { deviceWhitelistCache } from '../../../config/cache.config';
import {
  createApprovedDeviceEntry,
  generateAuthToken,
  serializeAuthUserPayload
} from './auth-token-oauth.helper';

export const DEMO_ADMIN_EMAIL = 'admin@spidermath.com';
export const DEMO_STUDENT_CODE = 'HA1001';
export const DEMO_STUDENT_EMAIL = 'student.demo@spidermath.com';
export const DEMO_STUDENT_PHONE = '01011112222';
export const DEMO_PARENT_PHONE = '01099990000';
export const DEMO_PARENT_EMAIL = 'parent.demo@spidermath.com';

export const demoLoginDtoSchema = z.object({
  role: z.enum(['STUDENT', 'PARENT', 'SUPER_ADMIN']),
  deviceUuid: z.string().trim().optional()
});

export type DemoLoginDto = z.infer<typeof demoLoginDtoSchema>;

export interface IDemoAccountsBundle {
  admin: IUserDocument;
  student: IUserDocument;
  parent: IUserDocument;
}

export class DemoAuthService {
  /**
   * Ensures the 3 canonical Demo accounts exist in MongoDB:
   * - SUPER_ADMIN (Teacher)
   * - Single Demo STUDENT (HA1001, Egyptian Curriculum, Sec 1, Term 1)
   * - Linked PARENT (linked to HA1001)
   */
  public async ensureDemoAccountsExist(): Promise<IDemoAccountsBundle> {
    let admin = await UserModel.findOne({ role: ROLES.SUPER_ADMIN });
    if (!admin) {
      admin = await UserModel.create({
        full_name: 'المهندسة / هبة عبد الوهاب',
        email: DEMO_ADMIN_EMAIL,
        phone: '01000000000',
        role: ROLES.SUPER_ADMIN,
        is_profile_completed: true,
        account_lock_status: 'ACTIVE'
      });
    }

    let student = await UserModel.findOne({
      role: ROLES.STUDENT,
      student_code: DEMO_STUDENT_CODE
    });

    if (!student) {
      student = await UserModel.create({
        full_name: 'أحمد محمد علي',
        email: DEMO_STUDENT_EMAIL,
        phone: DEMO_STUDENT_PHONE,
        parent_phone: DEMO_PARENT_PHONE,
        country: 'EG',
        governorate: 'CAIRO',
        role: ROLES.STUDENT,
        student_code: DEMO_STUDENT_CODE,
        curriculum: 'EGYPTIAN',
        grade_level: 'SEC_1',
        academic_term: 'TERM_1',
        is_profile_completed: true,
        account_lock_status: 'ACTIVE',
        has_active_subscription: true,
        total_xp: 120,
        approved_devices: [
          createApprovedDeviceEntry('demo-default-device-000000000001', 'Demo Browser', 'Web', '127.0.0.1')
        ]
      });

      await CounterModel.updateOne(
        { _id: 'student_ha_code' },
        { $set: { seq: 1001 } },
        { upsert: true }
      );
    } else if (student.is_archived || student.account_lock_status !== 'ACTIVE' || student.grade_level !== 'SEC_1') {
      student.is_archived = false;
      student.account_lock_status = 'ACTIVE';
      student.curriculum = 'EGYPTIAN';
      student.grade_level = 'SEC_1';
      student.academic_term = 'TERM_1';
      student.is_profile_completed = true;
      await student.save();
    }

    let parent = await UserModel.findOne({
      role: ROLES.PARENT,
      $or: [{ phone: DEMO_PARENT_PHONE }, { email: DEMO_PARENT_EMAIL }]
    });

    const studentObjectId = student._id as Types.ObjectId;
    if (!parent) {
      parent = await UserModel.create({
        full_name: 'ولي أمر أحمد محمد علي',
        email: DEMO_PARENT_EMAIL,
        phone: DEMO_PARENT_PHONE,
        country: 'EG',
        role: ROLES.PARENT,
        is_profile_completed: true,
        account_lock_status: 'ACTIVE',
        linked_children: [studentObjectId]
      });
    } else {
      const alreadyLinked = (parent.linked_children || []).some(
        (id) => id.toString() === studentObjectId.toString()
      );
      if (!alreadyLinked) {
        parent.linked_children = [...(parent.linked_children || []), studentObjectId];
        await parent.save();
      }
    }

    return { admin, student, parent };
  }

  /**
   * Passwordless 1-click Demo login for STUDENT, PARENT, or SUPER_ADMIN.
   */
  public async demoLoginByRole(dto: DemoLoginDto, clientIp?: string) {
    const { admin, student, parent } = await this.ensureDemoAccountsExist();
    const effectiveDeviceUuid =
      dto.deviceUuid && dto.deviceUuid.length >= 16
        ? dto.deviceUuid
        : 'demo-device-uuid-0000000000000001';

    if (dto.role === ROLES.SUPER_ADMIN) {
      const token = generateAuthToken({
        sub: admin._id.toString(),
        role: ROLES.SUPER_ADMIN,
        deviceUuid: effectiveDeviceUuid
      });
      return {
        token,
        user: serializeAuthUserPayload(admin, { stringIds: true })
      };
    }

    if (dto.role === ROLES.PARENT) {
      const token = generateAuthToken({
        sub: parent._id.toString(),
        role: ROLES.PARENT,
        deviceUuid: effectiveDeviceUuid
      });
      return {
        token,
        user: serializeAuthUserPayload(parent, { stringIds: true })
      };
    }

    // STUDENT (HA1001 - First Secondary)
    const now = new Date();
    const activeSubsCount = await SubscriptionModel.countDocuments({
      student_id: student._id,
      subscription_status: 'ACTIVE',
      expires_at: { $gt: now }
    });
    const hasActiveSub = activeSubsCount > 0;

    // Keep demo student accessible from any visitor's device without triggering Device Lock
    const existingDevice = (student.approved_devices || []).some(
      (d) => d.device_uuid === effectiveDeviceUuid
    );
    if (!existingDevice) {
      const trimmedDevices = (student.approved_devices || []).slice(-19);
      trimmedDevices.push(
        createApprovedDeviceEntry(effectiveDeviceUuid, 'Demo Device', 'Web Browser', clientIp || '127.0.0.1')
      );
      student.approved_devices = trimmedDevices;
    }

    student.has_active_subscription = hasActiveSub;
    student.account_lock_status = 'ACTIVE';
    student.last_seen_at = now;
    await student.save();

    deviceWhitelistCache.delete(`device_whitelist:${student._id.toString()}`);

    const token = generateAuthToken({
      sub: student._id.toString(),
      role: ROLES.STUDENT,
      deviceUuid: effectiveDeviceUuid,
      studentCode: student.student_code
    });

    return {
      token,
      user: serializeAuthUserPayload(student, {
        stringIds: true,
        hasActiveSubscriptionOverride: hasActiveSub
      })
    };
  }
}

export const demoAuthService = new DemoAuthService();
