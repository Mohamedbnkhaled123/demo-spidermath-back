import { Types } from 'mongoose';
import { SubscriptionModel } from '../../models/subscription.model';
import { isAcademicTrackCompatible } from '../constants/curriculum-hierarchy.constant';
import { AppError } from './app-error.util';
import { ERROR_CODES, ErrorCode } from '../constants/error-codes.constant';

export interface IActiveSubscriptionFilterOptions {
  studentId?: Types.ObjectId | string;
  unitPackageId?: Types.ObjectId | string;
  includeNoExpiry?: boolean;
  now?: Date;
}

/**
 * Builds a canonical MongoDB query filter for active student unit subscriptions.
 */
export function buildActiveSubscriptionFilter(
  options: IActiveSubscriptionFilterOptions = {}
): Record<string, unknown> {
  const now = options.now ?? new Date();
  const filter: Record<string, unknown> = {
    subscription_status: 'ACTIVE'
  };

  if (options.studentId !== undefined) {
    filter.student_id = options.studentId;
  }

  if (options.unitPackageId !== undefined) {
    filter.unit_package_id = options.unitPackageId;
  }

  if (options.includeNoExpiry) {
    filter.$or = [
      { expires_at: { $gt: now } },
      { expires_at: null },
      { expires_at: { $exists: false } }
    ];
  } else {
    filter.expires_at = { $gt: now };
  }

  return filter;
}

/**
 * Fetches active subscriptions for a student and extracts their subscribed unit package IDs.
 */
export async function getActiveSubscribedUnitIds(
  studentId: Types.ObjectId | string,
  options?: { includeNoExpiry?: boolean; now?: Date; select?: string }
): Promise<{ activeSubs: any[]; unitIds: Types.ObjectId[] }> {
  const filter = buildActiveSubscriptionFilter({
    studentId,
    includeNoExpiry: options?.includeNoExpiry ?? true,
    now: options?.now
  });

  const activeSubs = await SubscriptionModel.find(filter)
    .select(options?.select ?? 'unit_package_id expires_at access_scope')
    .lean();

  const unitIds = activeSubs
    .map((s: any) => s.unit_package_id)
    .filter((id: any) => !!id) as Types.ObjectId[];

  return { activeSubs, unitIds };
}

export interface IAssertTrackCompatibleParams {
  student: { curriculum?: string | null; grade_level?: string | null; role?: string | null } | null;
  studentId: Types.ObjectId | string;
  targetCurriculum?: string | null;
  targetGradeLevel?: string | null;
  unitPackageId?: Types.ObjectId | string | null;
  allowActiveSubscriptionBypass?: boolean;
  errorMessage: string;
  statusCode?: number;
  errorCode?: ErrorCode;
}

/**
 * Enforces strict student academic track (curriculum + grade level) isolation,
 * optionally allowing an explicit active unit subscription to grant access.
 */
export async function assertStudentTrackCompatibleOrSubscribed(
  params: IAssertTrackCompatibleParams
): Promise<void> {
  const {
    student,
    studentId,
    targetCurriculum,
    targetGradeLevel,
    unitPackageId,
    allowActiveSubscriptionBypass = true,
    errorMessage,
    statusCode = 403,
    errorCode = ERROR_CODES.FORBIDDEN_403
  } = params;

  if (!student || !student.grade_level || !targetGradeLevel) {
    return;
  }

  if (
    isAcademicTrackCompatible(
      student.curriculum,
      student.grade_level,
      targetCurriculum,
      targetGradeLevel
    )
  ) {
    return;
  }

  if (allowActiveSubscriptionBypass && unitPackageId) {
    const resolvedStudentId =
      typeof studentId === 'string' && Types.ObjectId.isValid(studentId)
        ? new Types.ObjectId(studentId)
        : studentId;

    const hasActiveUnitSub = await SubscriptionModel.exists({
      student_id: resolvedStudentId,
      unit_package_id: unitPackageId,
      subscription_status: 'ACTIVE'
    });

    if (hasActiveUnitSub) {
      return;
    }
  }

  throw new AppError(errorMessage, statusCode, errorCode);
}
