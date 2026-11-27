import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { Types } from 'mongoose';
import { env } from '../../../config/env.config';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { UserRole, ROLES } from '../../../common/constants/roles.constant';
import { AcademicTermType } from '../../../common/constants/curriculum-hierarchy.constant';
import { IJwtPayload } from '../../../common/interfaces/auth-payload.interface';
import { IApprovedDevice, IUserDocument, UserModel } from '../../../models/user.model';
import { CmsConfigModel } from '../../../models/cms-config.model';
import { PlacementAttemptModel } from '../../../models/placement-attempt.model';
import { primeStudentLastSeenThrottle } from '../../../middlewares/auth.middleware';

const googleClient = new OAuth2Client(env.GOOGLE_CLIENT_ID);

export interface IVerifiedGoogleIdentity {
  googleId: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
}

/**
 * Generates a 512-bit signed JWT using HS512 algorithm.
 */
export function generateAuthToken(payload: {
  sub: string;
  role: UserRole;
  deviceUuid: string;
  studentCode?: string;
}): string {
  const jwtPayload: IJwtPayload = {
    sub: payload.sub,
    role: payload.role,
    deviceUuid: payload.deviceUuid,
    studentCode: payload.studentCode
  };

  return jwt.sign(jwtPayload, env.JWT_SECRET, {
    algorithm: 'HS512',
    expiresIn: env.JWT_EXPIRES_IN as any
  });
}

/**
 * Verifies either a Google OAuth2 Access Token (ya29...) or GIS ID Token and returns normalized identity.
 */
export async function verifyGoogleOAuthToken(
  idToken: string,
  emailOverride?: string,
  fullNameOverride?: string
): Promise<IVerifiedGoogleIdentity> {
  let googleId: string;
  let email: string | undefined;
  let fullName: string;
  let avatarUrl: string | null = null;

  if (
    env.NODE_ENV !== 'production' &&
    (idToken === 'DEV_MOCK_GOOGLE_TOKEN' ||
      idToken.startsWith('DEV_MOCK_') ||
      idToken.startsWith('test_token_') ||
      idToken.startsWith('mock_') ||
      idToken.startsWith('dev_'))
  ) {
    if (emailOverride) {
      email = emailOverride.trim().toLowerCase();
      googleId = `gid_${Buffer.from(email).toString('hex').slice(0, 24)}`;
      fullName = fullNameOverride?.trim() || (email.split('@')[0] as string) || 'طالب سبايدر ماث';
    } else if (idToken === 'DEV_MOCK_GOOGLE_TOKEN') {
      googleId = 'mock-google-id-111122223333';
      email = 'student.test@spidermath.com';
      fullName = 'أحمد محمد علي';
    } else {
      googleId = idToken.replace(/^(test_token_|DEV_MOCK_|mock_|dev_)/, 'google_id_');
      email = `${googleId}@spidermath.test`;
      fullName = fullNameOverride || 'Test Student';
    }
    return { googleId, email, fullName, avatarUrl };
  }

  try {
    if (idToken.startsWith('ya29.')) {
      const googleRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${idToken}` }
      });
      if (!googleRes.ok) {
        throw new AppError(
          'Google OAuth token verification failed. Please re-authenticate.',
          401,
          ERROR_CODES.INVALID_TOKEN_401
        );
      }
      const googlePayload: any = await googleRes.json();
      googleId = googlePayload.sub;
      email =
        typeof googlePayload.email === 'string'
          ? googlePayload.email.trim().toLowerCase()
          : undefined;
      fullName = googlePayload.name || 'Spider Math User';
      avatarUrl = googlePayload.picture || null;
    } else {
      const ticket = await googleClient.verifyIdToken({
        idToken,
        audience: env.GOOGLE_CLIENT_ID
      });
      const googlePayload = ticket.getPayload();

      if (!googlePayload || !googlePayload.sub) {
        throw new AppError('Invalid Google ID Token payload', 401, ERROR_CODES.INVALID_TOKEN_401);
      }

      googleId = googlePayload.sub;
      email =
        typeof googlePayload.email === 'string'
          ? googlePayload.email.trim().toLowerCase()
          : undefined;
      fullName = googlePayload.name || 'Spider Math User';
      avatarUrl = googlePayload.picture || null;
    }

    if (!email) {
      throw new AppError(
        'Google account does not have an associated verified email address',
        400,
        ERROR_CODES.BAD_REQUEST_400
      );
    }

    return { googleId, email, fullName, avatarUrl };
  } catch (err: any) {
    if (err instanceof AppError) throw err;
    throw new AppError(
      `Google OAuth verification failed: ${err.message}`,
      401,
      ERROR_CODES.INVALID_TOKEN_401
    );
  }
}

/**
 * Links an anonymous placement test attempt to an authenticated student user.
 */
export async function linkPlacementAttemptToUser(
  attemptId: string | undefined,
  userId: Types.ObjectId,
  studentCode?: string | null
): Promise<void> {
  if (!attemptId || !Types.ObjectId.isValid(attemptId)) {
    return;
  }
  await PlacementAttemptModel.findOneAndUpdate(
    {
      _id: new Types.ObjectId(attemptId),
      $or: [
        { linked_user_id: null },
        { linked_user_id: { $exists: false } },
        { linked_user_id: userId }
      ]
    },
    {
      $set: {
        is_unlocked_by_auth: true,
        linked_user_id: userId,
        ...(studentCode ? { student_code: studentCode } : {})
      }
    }
  );
}

export type AuthUserPayloadVariant = 'minimal' | 'full' | 'device_status';

/**
 * Unified dual camelCase + snake_case user payload serializer replacing 9 duplicated object literals.
 */
export function serializeAuthUserPayload(
  user: IUserDocument,
  options?: {
    variant?: AuthUserPayloadVariant;
    isProfileCompletedOverride?: boolean;
    hasActiveSubscriptionOverride?: boolean;
    stringIds?: boolean;
  }
): Record<string, any> {
  const variant = options?.variant ?? 'full';
  const idStr = user._id.toString();
  const idVal = options?.stringIds ? idStr : user._id;
  const isProfileCompleted =
    options?.isProfileCompletedOverride !== undefined
      ? options.isProfileCompletedOverride
      : user.is_profile_completed;
  const hasActiveSubscription =
    options?.hasActiveSubscriptionOverride !== undefined
      ? options.hasActiveSubscriptionOverride
      : user.has_active_subscription;

  if (variant === 'minimal') {
    return {
      id: idVal,
      _id: idStr,
      fullName: user.full_name,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      parentPhone: user.parent_phone,
      parent_phone: user.parent_phone,
      country: user.country,
      governorate: user.governorate,
      role: user.role,
      avatarUrl: user.avatar_url,
      avatar_url: user.avatar_url,
      has_active_subscription: hasActiveSubscription,
      isProfileCompleted
    };
  }

  const fullPayload: Record<string, any> = {
    id: idVal,
    _id: idStr,
    studentCode: user.student_code,
    student_ha_code: user.student_code,
    fullName: user.full_name,
    full_name: user.full_name,
    email: user.email,
    phone: user.phone,
    parentPhone: user.parent_phone,
    parent_phone: user.parent_phone,
    country: user.country,
    governorate: user.governorate,
    role: user.role,
    curriculum: user.curriculum,
    gradeLevel: user.grade_level,
    grade_level: user.grade_level,
    academicTerm: user.academic_term,
    academic_term: user.academic_term,
    totalXp: user.total_xp,
    total_xp: user.total_xp,
    avatarUrl: user.avatar_url,
    avatar_url: user.avatar_url,
    has_active_subscription: hasActiveSubscription,
    isProfileCompleted
  };

  if (variant === 'device_status') {
    fullPayload.account_lock_status = 'ACTIVE';
  }

  return fullPayload;
}

export function createApprovedDeviceEntry(
  deviceUuid: string,
  deviceType: string,
  browserInfo: string,
  ipAddress?: string
): IApprovedDevice {
  return {
    device_uuid: deviceUuid,
    device_type: deviceType,
    browser_info: browserInfo,
    ip_address: ipAddress,
    approved_at: new Date()
  };
}

export async function resolveDefaultAcademicTerm(explicitTerm?: AcademicTermType): Promise<AcademicTermType> {
  if (explicitTerm) return explicitTerm;
  const cms = await CmsConfigModel.findOne({ singleton_key: 'MAIN_SITE_CONFIG' })
    .select('active_academic_term')
    .lean();
  return (cms?.active_academic_term as AcademicTermType) || 'TERM_1';
}

export async function touchStudentActivityAndPlacement(
  user: IUserDocument,
  placementAttemptId?: string
): Promise<void> {
  if (user.role !== ROLES.STUDENT) return;
  primeStudentLastSeenThrottle(user._id.toString());
  UserModel.updateOne({ _id: user._id }, { $set: { last_seen_at: new Date() } }).catch(() => {});
  await linkPlacementAttemptToUser(placementAttemptId, user._id, user.student_code);
}
