import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { ROLES } from '../../../common/constants/roles.constant';
import { deviceWhitelistCache } from '../../../config/cache.config';
import { generateStudentHaCode } from '../../../common/utils/ha-code-generator.util';
import { UserModel, IUserDocument } from '../../../models/user.model';
import { PlacementAttemptModel } from '../../../models/placement-attempt.model';
import { GoogleLoginDto } from '../dto/google-login.dto';
import { CompleteProfileDto } from '../dto/complete-profile.dto';
import { ParentActivateLoginDto, ParentLinkChildDto } from '../dto/parent-auth.dto';
import { DirectRegisterStudentDto } from '../dto/direct-register.dto';
import { UpdateProfileDto } from '../dto/update-profile.dto';
import {
  validatePhoneNumber,
  arePhoneNumbersIdentical,
  buildPhoneLookupVariants,
  compactPhoneNumber,
  isSameStudentPhoneNumber
} from '../../../common/utils/phone-validator.util';
import {
  getEffectiveCurriculumForRecord,
  CurriculumType
} from '../../../common/constants/curriculum-hierarchy.constant';
import { primeStudentLastSeenThrottle } from '../../../middlewares/auth.middleware';
import {
  createApprovedDeviceEntry,
  generateAuthToken,
  linkPlacementAttemptToUser,
  resolveDefaultAcademicTerm,
  serializeAuthUserPayload,
  touchStudentActivityAndPlacement,
  verifyGoogleOAuthToken
} from './auth-token-oauth.helper';
import { deviceSecurityService } from './device-security.service';

export class StudentParentAuthService {
  /**
   * Ensures a student's phone number is unique across all student accounts before issuing an HA code or saving.
   */
  private async ensureStudentPhoneIsUnique(
    rawPhone: string,
    country: string = 'EG',
    excludeUserId?: unknown
  ): Promise<string> {
    const cleanPhone = compactPhoneNumber(rawPhone) || rawPhone.trim();
    const lookupVariants = buildPhoneLookupVariants(cleanPhone, country);

    const candidates = await UserModel.find({
      role: ROLES.STUDENT,
      ...(excludeUserId ? { _id: { $ne: excludeUserId } } : {}),
      phone: { $in: lookupVariants }
    })
      .select('_id phone country')
      .lean();

    const duplicate = Array.isArray(candidates)
      ? candidates.find(
          (candidate: any) =>
            candidate?.phone &&
            isSameStudentPhoneNumber(candidate.phone, candidate.country, cleanPhone, country)
        )
      : null;

    if (duplicate) {
      throw new AppError(
        'رقم هاتف الطالب مسجل مسبقاً في المنصة. يرجى تسجيل الدخول بحسابك أو بكود الطالب بدلاً من إنشاء حساب جديد.',
        409,
        ERROR_CODES.PHONE_ALREADY_REGISTERED_409
      );
    }

    return cleanPhone;
  }

  private buildIncompleteProfileResponse(user: IUserDocument, deviceUuid: string, isNewUser: boolean) {
    const token = generateAuthToken({
      sub: user._id.toString(),
      role: user.role,
      deviceUuid,
      studentCode: user.student_code
    });
    return {
      isNewUser,
      isProfileCompleted: false,
      isPendingApproval: false as const,
      token,
      user: serializeAuthUserPayload(user, {
        variant: 'minimal',
        isProfileCompletedOverride: isNewUser ? user.is_profile_completed : false
      })
    };
  }

  /**
   * Verifies Google OAuth2 ID Token and handles 1st device auto-approval vs 2nd device additive request.
   */
  public async loginWithGoogle(dto: GoogleLoginDto, ipAddress?: string) {
    const { googleId, email, fullName, avatarUrl } = await verifyGoogleOAuthToken(
      dto.idToken,
      dto.email,
      dto.fullName
    );

    let user = await UserModel.findOne({
      $or: [{ google_id: googleId }, ...(email ? [{ email }] : [])]
    });

    if (dto.intent === 'login') {
      if (!user) {
        throw new AppError(
          'هذا الحساب غير مسجل في المنصة مسبقاً. يرجى إنشاء حساب جديد كطالب أولاً.',
          404,
          ERROR_CODES.STUDENT_NOT_FOUND_404
        );
      }
      if (!user.is_profile_completed) {
        await touchStudentActivityAndPlacement(user, dto.placementAttemptId);
        return this.buildIncompleteProfileResponse(user, dto.deviceUuid, false);
      }
    }

    // SIGNUP INTENT: Brand New Student (1st Device -> Auto-Approve)
    if (!user) {
      const firstDevice = createApprovedDeviceEntry(dto.deviceUuid, dto.deviceType, dto.browserInfo, ipAddress);
      user = await UserModel.create({
        google_id: googleId,
        email,
        full_name: fullName,
        avatar_url: avatarUrl,
        role: ROLES.STUDENT,
        country: 'EG',
        is_profile_completed: false,
        approved_devices: [firstDevice],
        account_lock_status: 'ACTIVE',
        last_seen_at: new Date()
      });

      primeStudentLastSeenThrottle(user._id.toString());
      deviceWhitelistCache.set(`device_whitelist:${user._id}`, new Set([dto.deviceUuid]), 5 * 60 * 1000);
      await linkPlacementAttemptToUser(dto.placementAttemptId, user._id, user.student_code);
      return this.buildIncompleteProfileResponse(user, dto.deviceUuid, true);
    }

    if (dto.intent === 'signup' && !user.is_profile_completed) {
      await touchStudentActivityAndPlacement(user, dto.placementAttemptId);
      return this.buildIncompleteProfileResponse(user, dto.deviceUuid, false);
    }

    if (!user.google_id) {
      user.google_id = googleId;
      await user.save();
    }

    if (user.account_lock_status === 'SUSPENDED') {
      throw new AppError(
        'Your account has been suspended. Please contact Eng. Heba Abdel-Wahab.',
        423,
        ERROR_CODES.ACCOUNT_SUSPENDED_423
      );
    }

    if (!Array.isArray(user.approved_devices) || user.approved_devices.length === 0) {
      user.approved_devices = [createApprovedDeviceEntry(dto.deviceUuid, dto.deviceType, dto.browserInfo, ipAddress)];
      user.account_lock_status = 'ACTIVE';
      user.pending_device_req = undefined;
      await user.save();
    }

    if (user.approved_devices.some((d) => d.device_uuid === dto.deviceUuid)) {
      await touchStudentActivityAndPlacement(user, dto.placementAttemptId);
      deviceWhitelistCache.set(
        `device_whitelist:${user._id}`,
        new Set(user.approved_devices.map((d) => d.device_uuid)),
        5 * 60 * 1000
      );

      const token = generateAuthToken({
        sub: user._id.toString(),
        role: user.role,
        deviceUuid: dto.deviceUuid,
        studentCode: user.student_code
      });

      return {
        isNewUser: false,
        isProfileCompleted: user.is_profile_completed,
        isPendingApproval: false as const,
        token,
        user: serializeAuthUserPayload(user, { variant: 'full' })
      };
    }

    await deviceSecurityService.registerPendingDeviceAndNotifyAdmin({
      user,
      deviceUuid: dto.deviceUuid,
      deviceType: dto.deviceType,
      browserInfo: dto.browserInfo,
      ipAddress,
      setAccountLockPending: true,
      swallowAdminNotifyError: false
    });

    return {
      isNewUser: false,
      isProfileCompleted: user.is_profile_completed,
      isPendingApproval: true as const,
      existingDevicesActive: true,
      message: 'This device is pending approval by Eng. Heba Abdel-Wahab.',
      deviceUuid: dto.deviceUuid,
      studentId: user._id.toString(),
      studentCode: user.student_code
    };
  }

  /**
   * Completes 5-level student profile and assigns atomic sequential HAxxxx code.
   */
  public async completeStudentProfile(studentId: string, dto: CompleteProfileDto) {
    const user = await UserModel.findById(studentId);
    if (!user) throw new AppError('Student account not found', 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    if (user.role !== ROLES.STUDENT) {
      throw new AppError('Only student profiles can be completed with curriculum taxonomy', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const effectiveCountry = dto.country || user.country || 'EG';
    const normalizedPhone = await this.ensureStudentPhoneIsUnique(dto.phone, effectiveCountry, user._id);

    let studentCode = user.student_code;
    if (!studentCode) {
      studentCode = await generateStudentHaCode();
      user.student_code = studentCode;
    }

    user.full_name = dto.fullName.trim();
    user.phone = normalizedPhone;
    user.parent_phone = dto.parentPhone.trim();
    user.curriculum = getEffectiveCurriculumForRecord(dto.curriculum, dto.gradeLevel) as CurriculumType;
    user.grade_level = dto.gradeLevel;
    user.academic_term = await resolveDefaultAcademicTerm(dto.academicTerm);
    user.country = dto.country || 'EG';
    user.governorate = dto.governorate || null;
    if (dto.avatarUrl) user.avatar_url = dto.avatarUrl;
    user.is_profile_completed = true;
    await user.save();

    await linkPlacementAttemptToUser(dto.placementAttemptId, user._id, studentCode);
    await PlacementAttemptModel.updateMany(
      { linked_user_id: user._id },
      { $set: { student_code: studentCode, is_unlocked_by_auth: true } }
    );

    const token = generateAuthToken({
      sub: user._id.toString(),
      role: user.role,
      deviceUuid: user.approved_devices[0]?.device_uuid || 'primary_device',
      studentCode
    });

    return {
      studentCode,
      token,
      user: serializeAuthUserPayload(user, { variant: 'full', isProfileCompletedOverride: true })
    };
  }

  /**
   * Registers a brand-new student directly via the platform form without requiring Google.
   */
  public async registerStudentDirect(dto: DirectRegisterStudentDto, ipAddress: string = '127.0.0.1') {
    const normalizedPhone = await this.ensureStudentPhoneIsUnique(dto.phone, dto.country || 'EG');
    const studentCode = await generateStudentHaCode();
    const deviceUuid = dto.deviceUuid || 'device_' + Math.random().toString(36).substring(2, 10);
    const firstDevice = createApprovedDeviceEntry(
      deviceUuid,
      dto.deviceType || 'Browser Desktop',
      dto.browserInfo || 'Spider Math Web Client',
      ipAddress
    );

    const user = await UserModel.create({
      student_code: studentCode,
      full_name: dto.fullName.trim(),
      email: dto.email ? dto.email.trim().toLowerCase() : `${studentCode.toLowerCase()}@spidermath.edu`,
      phone: normalizedPhone,
      parent_phone: dto.parentPhone.trim(),
      role: ROLES.STUDENT,
      curriculum: getEffectiveCurriculumForRecord(dto.curriculum, dto.gradeLevel) as CurriculumType,
      grade_level: dto.gradeLevel,
      academic_term: await resolveDefaultAcademicTerm(dto.academicTerm),
      country: dto.country || 'EG',
      governorate: dto.governorate || null,
      avatar_url: dto.avatarUrl || null,
      is_profile_completed: true,
      approved_devices: [firstDevice],
      account_lock_status: 'ACTIVE',
      total_xp: 50,
      has_active_subscription: false,
      last_seen_at: new Date()
    });

    primeStudentLastSeenThrottle(user._id.toString());
    await linkPlacementAttemptToUser(dto.placementAttemptId, user._id, studentCode);

    const token = generateAuthToken({
      sub: user._id.toString(),
      role: user.role,
      deviceUuid,
      studentCode
    });

    return {
      studentCode,
      token,
      user: serializeAuthUserPayload(user, {
        variant: 'full',
        isProfileCompletedOverride: true,
        hasActiveSubscriptionOverride: false
      })
    };
  }

  /**
   * Updates an existing student's personal details (Name, Phone, Parent Phone, Avatar, Governorate).
   */
  public async updateStudentProfile(studentId: string, dto: UpdateProfileDto) {
    const user = await UserModel.findById(studentId);
    if (!user) throw new AppError('لم يتم العثور على حساب الطالب', 404, ERROR_CODES.STUDENT_NOT_FOUND_404);

    const country = user.country || 'EG';
    let newPhone = user.phone;
    if (dto.phone) {
      const val = validatePhoneNumber(dto.phone, country);
      if (!val.isValid) throw new AppError(val.messageAr, 400, ERROR_CODES.BAD_REQUEST_400);
      newPhone = await this.ensureStudentPhoneIsUnique(dto.phone, country, user._id);
    }

    const newParentPhone = dto.parentPhone ? dto.parentPhone.trim() : user.parent_phone;
    if (dto.parentPhone) {
      const val = validatePhoneNumber(dto.parentPhone, country);
      if (!val.isValid) throw new AppError(val.messageAr, 400, ERROR_CODES.BAD_REQUEST_400);
    }

    if (newPhone && newParentPhone && arePhoneNumbersIdentical(newPhone, newParentPhone, country)) {
      throw new AppError('رقم هاتف ولي الأمر لا يمكن أن يكون مطابقاً لرقم هاتف الطالب نهائياً.', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    if (dto.fullName) user.full_name = dto.fullName.trim();
    if (dto.phone) user.phone = newPhone;
    if (dto.parentPhone) user.parent_phone = dto.parentPhone.trim();
    const avatar = dto.avatarUrl !== undefined ? dto.avatarUrl : (dto as any).avatar_url;
    if (avatar !== undefined) user.avatar_url = avatar;
    if (dto.governorate !== undefined) user.governorate = dto.governorate as any;

    await user.save();
    return { user: serializeAuthUserPayload(user, { variant: 'full' }) };
  }

  /**
   * Directly authenticates a student via their unique HAxxxx code.
   */
  public async studentCodeLogin(dto: {
    student_ha_code: string;
    deviceUuid?: string;
    placementAttemptId?: string;
  }) {
    const code = (dto.student_ha_code || '').trim().toUpperCase();
    const student = await UserModel.findOne({ student_code: code });
    if (!student) {
      throw new AppError(`لم يتم العثور على طالب مسجل بالكود: ${code}`, 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    }

    const deviceUuid = dto.deviceUuid || 'browser_student_device';
    const isDeviceApproved =
      Array.isArray(student.approved_devices) &&
      student.approved_devices.some((d) => d.device_uuid === deviceUuid);

    if (isDeviceApproved) {
      primeStudentLastSeenThrottle(student._id.toString());
      UserModel.updateOne({ _id: student._id }, { $set: { last_seen_at: new Date() } }).catch(() => {});
      await linkPlacementAttemptToUser(dto.placementAttemptId, student._id, student.student_code);

      deviceWhitelistCache.set(
        `device_whitelist:${student._id}`,
        new Set(student.approved_devices.map((d) => d.device_uuid)),
        30 * 60 * 1000
      );

      const token = generateAuthToken({
        sub: student._id.toString(),
        role: student.role,
        deviceUuid,
        studentCode: student.student_code
      });

      return { token, user: serializeAuthUserPayload(student, { variant: 'full', stringIds: true }) };
    }

    await deviceSecurityService.registerPendingDeviceAndNotifyAdmin({
      user: student,
      deviceUuid,
      deviceType: 'Web Device',
      browserInfo: 'Browser Client',
      ipAddress: '127.0.0.1',
      notificationBrowserInfo: 'Student Code Login',
      setAccountLockPending: false,
      swallowAdminNotifyError: true
    });

    throw new AppError(
      'هذا الجهاز جديد وبانتظار اعتماد م/ هبة عبدالوهاب قبل السماح بالدخول.',
      423,
      ERROR_CODES.DEVICE_PENDING_APPROVAL_423,
      {
        deviceUuid,
        accountLockStatus: 'PENDING_DEVICE_APPROVAL',
        existingDevicesActive: true,
        studentId: student._id.toString(),
        studentCode: student.student_code
      }
    );
  }

  /**
   * Matches parent phone + student HAxxxx code, links child, and signs parent token.
   */
  public async parentActivateLogin(dto: ParentActivateLoginDto, ipAddress?: string) {
    const student = await UserModel.findOne({ student_code: dto.studentCode });
    if (!student) {
      throw new AppError(`No student found with Student Code: ${dto.studentCode}`, 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    }

    if (student.parent_phone && student.parent_phone !== dto.parentPhone) {
      throw new AppError('Provided parent phone does not match registered student profile', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    if (!student.parent_phone) {
      student.parent_phone = dto.parentPhone;
      await student.save();
    }

    const phoneVariants = buildPhoneLookupVariants(dto.parentPhone);
    let parent = await UserModel.findOne({
      role: ROLES.PARENT,
      $or: [{ phone: { $in: phoneVariants } }, { phone_number: { $in: phoneVariants } }]
    });
    if (!parent) {
      parent = await UserModel.create({
        full_name: dto.fullName || `ولي أمر الطالب ${student.full_name}`,
        phone: dto.parentPhone,
        role: ROLES.PARENT,
        country: student.country || 'EG',
        is_profile_completed: true,
        linked_children: [student._id],
        account_lock_status: 'ACTIVE',
        approved_devices: [createApprovedDeviceEntry(dto.deviceUuid, 'Parent Portal Device', 'Web Browser', ipAddress)]
      });
    } else {
      await UserModel.findByIdAndUpdate(parent._id, { $addToSet: { linked_children: student._id } });
      parent = (await UserModel.findById(parent._id))!;
    }

    const token = generateAuthToken({ sub: parent._id.toString(), role: ROLES.PARENT, deviceUuid: dto.deviceUuid });

    return {
      parent: {
        id: parent._id,
        fullName: parent.full_name,
        phone: parent.phone,
        role: parent.role,
        linkedChildren: [
          {
            id: student._id,
            studentCode: student.student_code,
            fullName: student.full_name,
            curriculum: student.curriculum,
            gradeLevel: student.grade_level,
            totalXp: student.total_xp
          }
        ]
      },
      token
    };
  }

  /**
   * Links an additional child to an already authenticated parent account.
   */
  public async parentLinkAdditionalChild(parentId: string, dto: ParentLinkChildDto) {
    const parent = await UserModel.findById(parentId);
    if (!parent || parent.role !== ROLES.PARENT) {
      throw new AppError('Parent account not found', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    const code = (dto.studentCode || (dto as any).student_ha_code || '').trim().toUpperCase();
    const student = await UserModel.findOne({ student_code: code });
    if (!student || student.role !== ROLES.STUDENT) {
      throw new AppError('كود الطالب غير صحيح أو لم يتم العثور على حساب الطالب.', 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    }

    const country = (student as any).country || 'EG';
    if (!arePhoneNumbersIdentical(parent.phone || '', student.parent_phone || '', country)) {
      throw new AppError('كود الطالب غير صحيح أو غير مرتبط برقم هاتف ولي الأمر المسجل.', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const updatedParent = await UserModel.findByIdAndUpdate(
      parentId,
      { $addToSet: { linked_children: student._id } },
      { new: true }
    ).populate('linked_children', 'full_name student_code curriculum grade_level total_xp avatar_url');

    return {
      parent: {
        id: updatedParent!._id,
        fullName: updatedParent!.full_name,
        linkedChildren: updatedParent!.linked_children
      },
      newlyLinkedChild: { id: student._id, studentCode: student.student_code, fullName: student.full_name }
    };
  }
}

export const studentParentAuthService = new StudentParentAuthService();
