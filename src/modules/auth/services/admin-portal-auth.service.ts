import { Types } from 'mongoose';
import { env } from '../../../config/env.config';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { ROLES } from '../../../common/constants/roles.constant';
import { UserModel, IUserDocument } from '../../../models/user.model';
import {
  AdminLoginDto,
  SetupAccessCodeDto,
  DevDeviceLoginDto,
  TeacherGoogleLoginDto,
  UpdateAdminSecurityDto
} from '../dto/admin-portal-auth.dto';
import {
  hashAccessCode,
  verifyAccessCode,
  generateDeviceTrustToken,
  hashDeviceTrustToken,
  verifyDeviceTrustToken
} from '../../../common/utils/access-code-hash.util';
import { generateAuthToken, verifyGoogleOAuthToken } from './auth-token-oauth.helper';

const ADMIN_AUTH_ATTEMPT_WINDOW_MS = 5 * 60 * 1000;
const ADMIN_AUTH_MAX_ATTEMPTS = 15;

export class AdminPortalAuthService {
  private adminAuthAttempts = new Map<string, { count: number; resetAt: number }>();

  private enforceAdminAuthRateLimit(bucketKey: string): void {
    const now = Date.now();
    const record = this.adminAuthAttempts.get(bucketKey);
    if (!record || record.resetAt <= now) {
      this.adminAuthAttempts.set(bucketKey, { count: 1, resetAt: now + ADMIN_AUTH_ATTEMPT_WINDOW_MS });
      return;
    }
    if (record.count >= ADMIN_AUTH_MAX_ATTEMPTS) {
      throw new AppError(
        'تم تجاوز الحد المسموح لمحاولات الدخول. يرجى الانتظار 5 دقائق.',
        429,
        ERROR_CODES.TOO_MANY_REQUESTS_429
      );
    }
    record.count += 1;
  }

  private clearAdminAuthRateLimit(bucketKey: string): void {
    this.adminAuthAttempts.delete(bucketKey);
  }

  private async loadSuperAdminOrThrow(
    selectFields: string,
    notFoundMessage = 'Super Admin account not found'
  ): Promise<IUserDocument> {
    const admin = await UserModel.findOne({ role: ROLES.SUPER_ADMIN }).select(selectFields);
    if (!admin) {
      throw new AppError(notFoundMessage, 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    }
    return admin;
  }

  private async assertEmailNotUsedByOtherUser(
    normalizedEmail: string,
    adminId: Types.ObjectId | string,
    errorMessage: string
  ): Promise<void> {
    const collision = await UserModel.findOne({
      email: normalizedEmail,
      _id: { $ne: adminId }
    }).select('_id role');
    if (collision) {
      throw new AppError(errorMessage, 409, ERROR_CODES.EMAIL_ALREADY_REGISTERED_409);
    }
  }

  private buildAdminAuthSession(
    admin: IUserDocument,
    portalScope: 'teacher' | 'dev',
    devDeviceTrustToken?: string,
    deviceUuid?: string
  ) {
    const token = generateAuthToken({
      sub: admin._id.toString(),
      role: admin.role,
      deviceUuid:
        (deviceUuid && deviceUuid.trim()) ||
        (portalScope === 'dev' ? 'dev_primary_device' : 'admin_primary_device')
    });
    return {
      token,
      portalScope,
      ...(devDeviceTrustToken ? { devDeviceTrustToken } : {}),
      user: {
        _id: admin._id.toString(),
        full_name: admin.full_name,
        email: admin.teacher_google_email || admin.email,
        role: admin.role
      }
    };
  }

  private async issueTrustedDevDeviceToken(
    adminId: Types.ObjectId | string,
    deviceUuid?: string,
    deviceType?: string,
    browserInfo?: string,
    ipAddress?: string
  ): Promise<string | undefined> {
    const cleanUuid = (deviceUuid || '').trim();
    if (
      !cleanUuid ||
      cleanUuid.length < 4 ||
      cleanUuid === 'SSR_STATIC_DEVICE_NODE' ||
      cleanUuid === 'SM-PENDING-FINGERPRINT'
    ) {
      return undefined;
    }

    const rawTrustToken = generateDeviceTrustToken();
    const tokenHash = hashDeviceTrustToken(rawTrustToken);
    const now = new Date();

    await UserModel.updateOne(
      { _id: adminId },
      { $pull: { trusted_dev_devices: { device_uuid: cleanUuid } } }
    );
    await UserModel.updateOne(
      { _id: adminId },
      {
        $push: {
          trusted_dev_devices: {
            $each: [
              {
                device_uuid: cleanUuid,
                token_hash: tokenHash,
                device_type: deviceType || 'Desktop Browser',
                browser_info: browserInfo || 'Spider Math Dev Client',
                ip_address: ipAddress,
                trusted_at: now,
                last_used_at: now
              }
            ],
            $slice: -10
          }
        }
      }
    );

    return rawTrustToken;
  }

  private getConfiguredAdminEmails(admin: IUserDocument): Set<string> {
    const allowed = new Set<string>();
    if (admin.teacher_google_email) {
      allowed.add(admin.teacher_google_email.trim().toLowerCase());
    }
    const envEmails = (env.ADMIN_GOOGLE_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    for (const email of envEmails) {
      allowed.add(email);
    }
    if (
      admin.email &&
      !admin.email.endsWith('@spidermath.com') &&
      !admin.email.endsWith('@spidermath.edu') &&
      !admin.email.endsWith('@spidermath.test')
    ) {
      allowed.add(admin.email.trim().toLowerCase());
    }
    return allowed;
  }

  public async getAdminPortalStatus() {
    const admin = await UserModel.findOne({ role: ROLES.SUPER_ADMIN }).select(
      '+teacher_access_code_hash +dev_access_code_hash teacher_google_email email'
    );
    if (!admin) {
      return { teacherCodeSet: false, teacherGoogleSet: false, devCodeSet: false };
    }
    const allowedEmails = this.getConfiguredAdminEmails(admin);
    return {
      teacherCodeSet: Boolean(admin.teacher_access_code_hash),
      teacherGoogleSet: allowedEmails.size > 0,
      devCodeSet: Boolean(admin.dev_access_code_hash)
    };
  }

  public async setupTeacherAccessCode(dto: SetupAccessCodeDto, ipAddress?: string) {
    const bucketKey = `teacher_setup:${ipAddress || 'unknown'}`;
    this.enforceAdminAuthRateLimit(bucketKey);

    const admin = await this.loadSuperAdminOrThrow('+teacher_access_code_hash +dev_access_code_hash');

    if (admin.teacher_access_code_hash || admin.teacher_google_email) {
      throw new AppError(
        'تم تسجيل بيانات دخول المعلمة مسبقاً. يمكنك تعديلها من داخل لوحة التحكم فقط.',
        403,
        ERROR_CODES.FORBIDDEN_403
      );
    }

    if (admin.dev_access_code_hash && verifyAccessCode(dto.accessCode, admin.dev_access_code_hash)) {
      throw new AppError('يجب اختيار كود مختلف عن كود المطور.', 409, ERROR_CODES.CONFLICT_409);
    }

    const updated = await UserModel.findOneAndUpdate(
      {
        _id: admin._id,
        role: ROLES.SUPER_ADMIN,
        $or: [{ teacher_access_code_hash: null }, { teacher_access_code_hash: { $exists: false } }]
      },
      { $set: { teacher_access_code_hash: hashAccessCode(dto.accessCode) } },
      { new: true }
    );

    if (!updated) {
      throw new AppError('تم تسجيل كود المعلمة مسبقاً.', 403, ERROR_CODES.FORBIDDEN_403);
    }

    this.clearAdminAuthRateLimit(bucketKey);
    return this.buildAdminAuthSession(updated, 'teacher');
  }

  public async setupDevAccessCode(dto: SetupAccessCodeDto, ipAddress?: string) {
    const bucketKey = `dev_setup:${ipAddress || 'unknown'}`;
    this.enforceAdminAuthRateLimit(bucketKey);

    const admin = await this.loadSuperAdminOrThrow('+teacher_access_code_hash +dev_access_code_hash');

    if (admin.dev_access_code_hash) {
      throw new AppError(
        'تم تسجيل كود المطور مسبقاً — التسجيل عبر هذا المدخل متاح لمرة واحدة فقط.',
        403,
        ERROR_CODES.FORBIDDEN_403
      );
    }

    if (admin.teacher_access_code_hash && verifyAccessCode(dto.accessCode, admin.teacher_access_code_hash)) {
      throw new AppError('يجب أن يكون كود المطور مختلفاً عن كود دخول المعلمة.', 409, ERROR_CODES.CONFLICT_409);
    }

    const updated = await UserModel.findOneAndUpdate(
      {
        _id: admin._id,
        role: ROLES.SUPER_ADMIN,
        $or: [{ dev_access_code_hash: null }, { dev_access_code_hash: { $exists: false } }]
      },
      { $set: { dev_access_code_hash: hashAccessCode(dto.accessCode) } },
      { new: true }
    );

    if (!updated) {
      throw new AppError(
        'تم تسجيل كود المطور مسبقاً — التسجيل متاح لمرة واحدة فقط.',
        403,
        ERROR_CODES.FORBIDDEN_403
      );
    }

    this.clearAdminAuthRateLimit(bucketKey);
    const devTrustToken = await this.issueTrustedDevDeviceToken(
      updated._id,
      dto.deviceUuid,
      dto.deviceType,
      dto.browserInfo,
      ipAddress
    );
    return this.buildAdminAuthSession(updated, 'dev', devTrustToken, dto.deviceUuid);
  }

  public async adminLogin(dto: AdminLoginDto, ipAddress?: string) {
    const mode = dto.mode === 'dev' ? 'dev' : 'teacher';
    const bucketKey = `admin_login:${mode}:${ipAddress || 'unknown'}`;
    this.enforceAdminAuthRateLimit(bucketKey);

    const admin = await this.loadSuperAdminOrThrow(
      '+teacher_access_code_hash +dev_access_code_hash',
      'Super Admin user not found'
    );

    const targetHash = mode === 'dev' ? admin.dev_access_code_hash : admin.teacher_access_code_hash;
    if (!targetHash) {
      throw new AppError(
        mode === 'dev' ? 'لم يتم تعيين كود المطور بعد.' : 'لم يتم تعيين كود المعلمة بعد.',
        401,
        ERROR_CODES.INVALID_CREDENTIALS_401
      );
    }

    if (!verifyAccessCode(dto.accessCode, targetHash)) {
      throw new AppError('كود الدخول السري غير صحيح.', 401, ERROR_CODES.INVALID_CREDENTIALS_401);
    }

    this.clearAdminAuthRateLimit(bucketKey);
    if (mode === 'dev') {
      const devTrustToken = await this.issueTrustedDevDeviceToken(
        admin._id,
        dto.deviceUuid,
        dto.deviceType,
        dto.browserInfo,
        ipAddress
      );
      return this.buildAdminAuthSession(admin, 'dev', devTrustToken, dto.deviceUuid);
    }
    return this.buildAdminAuthSession(admin, 'teacher');
  }

  public async devDeviceLogin(dto: DevDeviceLoginDto, ipAddress?: string) {
    const bucketKey = `dev_device_login:${ipAddress || 'unknown'}`;
    this.enforceAdminAuthRateLimit(bucketKey);

    const admin = await UserModel.findOne({ role: ROLES.SUPER_ADMIN }).select(
      '+dev_access_code_hash +trusted_dev_devices'
    );
    if (!admin || !admin.dev_access_code_hash) {
      throw new AppError('لم يتم تعيين كود المطور بعد.', 401, ERROR_CODES.INVALID_CREDENTIALS_401);
    }

    const cleanUuid = (dto.deviceUuid || '').trim();
    const matchedDevice = (admin.trusted_dev_devices || []).find((d) => d.device_uuid === cleanUuid);
    if (!matchedDevice || !verifyDeviceTrustToken(dto.deviceTrustToken, matchedDevice.token_hash)) {
      throw new AppError(
        'هذا الجهاز غير موثق للدخول التلقائي — يرجى إدخال كلمة مرور المطور.',
        401,
        ERROR_CODES.INVALID_CREDENTIALS_401
      );
    }

    await UserModel.updateOne(
      { _id: admin._id, 'trusted_dev_devices.device_uuid': cleanUuid },
      { $set: { 'trusted_dev_devices.$.last_used_at': new Date() } }
    ).catch(() => {});

    this.clearAdminAuthRateLimit(bucketKey);
    return this.buildAdminAuthSession(admin, 'dev', undefined, cleanUuid);
  }

  public async teacherGoogleLogin(dto: TeacherGoogleLoginDto, ipAddress?: string) {
    const bucketKey = `teacher_google:${ipAddress || 'unknown'}`;
    this.enforceAdminAuthRateLimit(bucketKey);

    const { email, googleId } = await verifyGoogleOAuthToken(dto.idToken, dto.email, dto.fullName);
    const normalizedEmail = email.trim().toLowerCase();

    const admin = await this.loadSuperAdminOrThrow(
      '+teacher_access_code_hash',
      'Super Admin user not found'
    );
    const allowedEmails = this.getConfiguredAdminEmails(admin);

    if (allowedEmails.size > 0) {
      if (!allowedEmails.has(normalizedEmail)) {
        throw new AppError(
          'حساب Google هذا غير مصرح له بالدخول إلى لوحة المعلمة.',
          403,
          ERROR_CODES.FORBIDDEN_403
        );
      }
      if (!admin.teacher_google_email) {
        await UserModel.updateOne({ _id: admin._id }, { $set: { teacher_google_email: normalizedEmail } }).catch(() => {});
      }
      if (!admin.google_id && googleId && !googleId.startsWith('mock')) {
        await UserModel.updateOne(
          { _id: admin._id, $or: [{ google_id: null }, { google_id: { $exists: false } }] },
          { $set: { google_id: googleId } }
        ).catch(() => {});
      }
      this.clearAdminAuthRateLimit(bucketKey);
      return this.buildAdminAuthSession(admin, 'teacher');
    }

    if (admin.teacher_access_code_hash) {
      throw new AppError(
        'لم يتم ربط حساب Google للمعلمة بعد. يرجى الدخول بالكود السري وربط إيميلك من إعدادات الإدارة.',
        403,
        ERROR_CODES.FORBIDDEN_403
      );
    }

    await this.assertEmailNotUsedByOtherUser(
      normalizedEmail,
      admin._id,
      'هذا البريد مسجل مسبقاً كحساب طالب أو ولي أمر ولا يمكن ربطه كحساب إدارة.'
    );

    const updated = await UserModel.findOneAndUpdate(
      {
        _id: admin._id,
        role: ROLES.SUPER_ADMIN,
        $or: [
          { teacher_google_email: null },
          { teacher_google_email: '' },
          { teacher_google_email: { $exists: false } }
        ]
      },
      { $set: { teacher_google_email: normalizedEmail } },
      { new: true }
    );

    if (!updated) {
      throw new AppError('تم ربط حساب Google مسبقاً بحساب مختلف.', 403, ERROR_CODES.FORBIDDEN_403);
    }

    this.clearAdminAuthRateLimit(bucketKey);
    return this.buildAdminAuthSession(updated, 'teacher');
  }

  public async getAdminSecuritySettings() {
    const admin = await this.loadSuperAdminOrThrow(
      '+teacher_access_code_hash +dev_access_code_hash +trusted_dev_devices teacher_google_email email'
    );
    return {
      teacherCodeSet: Boolean(admin.teacher_access_code_hash),
      teacherGoogleEmail: admin.teacher_google_email || '',
      devCodeSet: Boolean(admin.dev_access_code_hash),
      trustedDevDevicesCount: Array.isArray(admin.trusted_dev_devices) ? admin.trusted_dev_devices.length : 0
    };
  }

  public async updateAdminSecuritySettings(dto: UpdateAdminSecurityDto) {
    const admin = await this.loadSuperAdminOrThrow(
      '+teacher_access_code_hash +dev_access_code_hash +trusted_dev_devices'
    );
    const updates: Record<string, any> = {};

    if (dto.teacherGoogleEmail !== undefined) {
      const normalized = (dto.teacherGoogleEmail || '').trim().toLowerCase();
      if (!normalized) {
        updates.teacher_google_email = null;
      } else {
        await this.assertEmailNotUsedByOtherUser(
          normalized,
          admin._id,
          'هذا البريد مسجل لحساب طالب أو ولي أمر ولا يمكن ربطه للإدارة.'
        );
        updates.teacher_google_email = normalized;
      }
    }

    if (dto.newTeacherCode) {
      if (admin.dev_access_code_hash && verifyAccessCode(dto.newTeacherCode, admin.dev_access_code_hash)) {
        throw new AppError('يجب اختيار كود للمعلمة مختلف عن كود المطور.', 409, ERROR_CODES.CONFLICT_409);
      }
      if (dto.newDevCode && dto.newTeacherCode.trim() === dto.newDevCode.trim()) {
        throw new AppError('يجب اختيار كودين مختلفين للمعلمة والمطور.', 409, ERROR_CODES.CONFLICT_409);
      }
      updates.teacher_access_code_hash = hashAccessCode(dto.newTeacherCode);
    }

    if (dto.newDevCode) {
      if (
        admin.dev_access_code_hash &&
        (!dto.currentDevCode || !verifyAccessCode(dto.currentDevCode, admin.dev_access_code_hash))
      ) {
        throw new AppError('يرجى إدخال كود المطور الحالي بشكل صحيح لتحديثه.', 401, ERROR_CODES.INVALID_CREDENTIALS_401);
      }
      if (admin.teacher_access_code_hash && verifyAccessCode(dto.newDevCode, admin.teacher_access_code_hash)) {
        throw new AppError('يجب اختيار كود مطور مختلف عن كود المعلمة.', 409, ERROR_CODES.CONFLICT_409);
      }
      updates.dev_access_code_hash = hashAccessCode(dto.newDevCode);
      updates.trusted_dev_devices = [];
    }

    if (dto.revokeDevDevices) {
      updates.trusted_dev_devices = [];
    }

    if (Object.keys(updates).length > 0) {
      await UserModel.updateOne({ _id: admin._id }, { $set: updates });
    }

    return this.getAdminSecuritySettings();
  }
}
