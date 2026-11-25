import crypto from 'crypto';
import mongoose, { Types } from 'mongoose';
import {
  AssessmentModel,
  IAssessmentDocument,
  IExtractionSource,
  IQuestionItem
} from '../../../models/assessment.model';
import { CloudinarySignedUploadAdapter } from '../adapters/cloudinary-signed-upload.adapter';
import {
  SubmissionModel,
  IMcqAnswer,
  ITextAnswer
} from '../../../models/submission.model';
import { SubscriptionModel } from '../../../models/subscription.model';
import { UnitPackageModel } from '../../../models/unit-package.model';
import { UserModel } from '../../../models/user.model';
import { GamificationLogModel } from '../../../models/gamification-log.model';
import { NotificationFactory } from '../../../common/factories/notification.factory';
import { notificationDispatchService } from '../../gamification-alerts/services/notification-dispatch.service';
import {
  assessmentAnswerKeyCache,
  LruCacheStore,
  publicCmsCache,
  IAssessmentAnswerKeyPayload
} from '../../../config/cache.config';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { ROLES, UserRole } from '../../../common/constants/roles.constant';
import {
  getCompatibleCurriculumsForQuery,
  isAcademicTrackCompatible
} from '../../../common/constants/curriculum-hierarchy.constant';
import { CreateAssessmentDto } from '../dto/assessment-create.dto';
import { UpdateAssessmentDto } from '../dto/assessment-update.dto';
import { SubmissionSyncDto } from '../dto/submission-sync.dto';
import {
  IQuestionMistakeResponseDto,
  IQuestionReviewResponseDto,
  ISolutionImageResponseDto,
  toSanitizedStudentQuestionDto,
  toSolutionImageResponseDto
} from '../dto/assessment-response.dto';
import { QuestionGraderFactory } from '../factories/question-grader.factory';
import { MonotonicTimingAuditStrategy } from '../strategies/monotonic-timing-audit.strategy';
import { QuizPassedXpStrategy } from '../strategies/xp-calculation.strategy';
import { validateAndNormalizeYouTubeUrl } from '../utils/youtube-url.util';
import { findMatchingParentUserIds } from '../../../common/utils/parent-lookup.util';

export interface IStartAssessmentResponse {
  assessment: Partial<IAssessmentDocument>;
  submissionId: string;
  idempotencyKey: string;
  attemptNumber: number;
  serverStartedAt: Date;
  isResumed: boolean;
  savedMcqAnswers: Record<string, number>;
  savedTextAnswers: Record<string, string>;
  savedSolutionImages: Array<{ questionId?: string; imageUrl: string; rotationDeg?: number; sizeKb?: number }>;
}

const ARABIC_CHAR_REGEX = /[\u0600-\u06FF]/;

/**
 * Resolves an English label without leaking Arabic text when `enVal` is missing.
 */
export function resolveSafeEnglishTitle(
  enVal: string | undefined | null,
  arVal: string | undefined | null,
  fallback: string
): string {
  const trimmedEn = typeof enVal === 'string' ? enVal.trim() : '';
  if (trimmedEn && !ARABIC_CHAR_REGEX.test(trimmedEn)) {
    return trimmedEn;
  }
  const trimmedAr = typeof arVal === 'string' ? arVal.trim() : '';
  if (trimmedAr && !ARABIC_CHAR_REGEX.test(trimmedAr)) {
    return trimmedAr;
  }
  return fallback;
}

/**
 * Computes the finalized update fields if an IN_PROGRESS submission has exceeded
 * its assessment time limit (+ 120s grace period). Returns null if still active or already synced.
 */
export function resolveExpiredSubmissionUpdate(
  sub: any,
  assessment: any,
  now: Date = new Date()
): {
  sync_queue_status: 'SYNCED_ONLINE';
  server_received_at: Date;
  client_submitted_at: Date;
  elapsed_time_sec: number;
  result_visibility: 'HIDDEN_PENDING_TEACHER' | 'PUBLISHED_TO_STUDENT_AND_PARENT';
  graded_at: Date | null;
} | null {
  if (!sub || sub.sync_queue_status !== 'IN_PROGRESS' || !sub.server_started_at) {
    return null;
  }

  const startedAt = new Date(sub.server_started_at);
  if (Number.isNaN(startedAt.getTime())) {
    return null;
  }

  const timeLimitSec = (Number(assessment?.time_limit_minutes) || 30) * 60 + 120;
  const elapsedSec = (now.getTime() - startedAt.getTime()) / 1000;
  if (elapsedSec <= timeLimitSec) {
    return null;
  }

  const hasEssay =
    Boolean(assessment?.has_essay_questions) ||
    (Array.isArray(assessment?.questions) &&
      assessment.questions.some(
        (q: any) => q?.question_type === 'ESSAY_PHOTO' || q?.question_type === 'ESSAY'
      ));
  const requiresReview = hasEssay || Boolean(assessment?.requires_teacher_review);

  return {
    sync_queue_status: 'SYNCED_ONLINE',
    server_received_at: now,
    client_submitted_at: sub.client_submitted_at ? new Date(sub.client_submitted_at) : now,
    elapsed_time_sec: timeLimitSec,
    result_visibility: requiresReview ? 'HIDDEN_PENDING_TEACHER' : 'PUBLISHED_TO_STUDENT_AND_PARENT',
    graded_at: requiresReview ? null : now
  };
}

/**
 * Maps a populated Submission document into a strictly bilingual student summary DTO.
 */
export function mapStudentSubmissionSummary(sub: any) {
  const assessment = sub.assessment_id;
  const unit = sub.unit_package_id;
  const totalPoints = assessment ? assessment.total_points : 0;
  const isInProgress = sub.sync_queue_status === 'IN_PROGRESS';
  const isPublished = !isInProgress && sub.result_visibility === 'PUBLISHED_TO_STUDENT_AND_PARENT';
  const isPending = !isInProgress && sub.result_visibility === 'HIDDEN_PENDING_TEACHER';
  const score = isPublished ? (sub.final_total_score ?? 0) : null;
  const percentage = (totalPoints > 0 && isPublished)
    ? Math.round(((sub.final_total_score ?? 0) / totalPoints) * 100)
    : null;

  let gradeLabelAr = isInProgress ? 'قيد الحل الآن' : (isPending ? 'في انتظار التصحيح اليدوي' : 'قيد التصحيح');
  let gradeLabelEn = isInProgress ? 'In Progress' : (isPending ? 'Pending Manual Review' : 'Grading in Progress');
  if (isPublished) {
    const pct = percentage ?? 0;
    if (pct >= 85) {
      gradeLabelAr = 'ممتاز';
      gradeLabelEn = 'Excellent';
    } else if (pct >= 65) {
      gradeLabelAr = 'جيد جداً';
      gradeLabelEn = 'Very Good';
    } else if (pct >= 50) {
      gradeLabelAr = 'جيد';
      gradeLabelEn = 'Good';
    } else {
      gradeLabelAr = 'يحتاج لمراجعة';
      gradeLabelEn = 'Needs Review';
    }
  }

  const rawDate = sub.graded_at ? new Date(sub.graded_at) : (sub.createdAt ? new Date(sub.createdAt) : null);
  const formattedDateAr = rawDate ? rawDate.toLocaleDateString('ar-EG', { dateStyle: 'medium' }) : '';
  const formattedDateEn = rawDate ? rawDate.toLocaleDateString('en-US', { dateStyle: 'medium' }) : '';

  const titleAr = assessment ? (assessment.title_ar || 'تقييم دراسي') : 'تقييم دراسي';
  const titleEn = resolveSafeEnglishTitle(assessment?.title_en, assessment?.title_ar, 'Academic Assessment');
  const unitTitleAr = unit ? (unit.title_ar || 'الوحدة الدراسية') : (assessment?.title_ar || 'الوحدة الدراسية');
  const unitTitleEn = unit
    ? resolveSafeEnglishTitle(unit.title_en, unit.title_ar, titleEn)
    : resolveSafeEnglishTitle(assessment?.title_en, assessment?.title_ar, 'Course Unit');

  const gradedByAr = isInProgress
    ? 'لم يُسلّم بعد'
    : (isPending ? 'في انتظار التصحيح اليدوي' : 'م/ هبة عبدالوهاب');
  const gradedByEn = isInProgress
    ? 'Not submitted yet'
    : (isPending ? 'Pending Manual Review' : 'Eng. Heba Abdelwahab');

  return {
    id: sub._id.toString(),
    submissionId: sub._id.toString(),
    assessmentId: assessment ? assessment._id.toString() : '',
    maxAttempts: assessment?.max_attempts || 1,
    attemptNumber: sub.attempt_number || 1,
    titleAr,
    titleEn,
    unitTitleAr,
    unitTitleEn,
    score,
    maxScore: totalPoints,
    percentage,
    gradeLabelAr,
    gradeLabelEn,
    status: isInProgress ? 'IN_PROGRESS' : (isPending ? 'PENDING_REVIEW' : (isPublished ? 'PUBLISHED' : sub.result_visibility)),
    syncQueueStatus: sub.sync_queue_status || 'SYNCED_ONLINE',
    isInProgress,
    isPending,
    gradedBy: gradedByAr,
    gradedByAr,
    gradedByEn,
    gradedDateAr: formattedDateAr,
    gradedDateEn: formattedDateEn,
    gradedAtIso: rawDate ? rawDate.toISOString() : undefined,
    feedbackUrl: isInProgress ? '' : `/student/submissions/${sub._id}/feedback`
  };
}

export interface ISyncSubmissionResponse {
  submissionId: string;
  idempotencyKey: string;
  syncQueueStatus: string;
  resultVisibility: string;
  mcqAutoScore: number | null;
  finalTotalScore: number | null;
  isSuspiciousFastSolve: boolean;
  clockTamperDetected: boolean;
  xpAwarded: number;
}

/**
 * Extended cache payload to include hasEssayQuestions, timeLimitMinutes and localized titles for batch alerts.
 */
let cachedSuperAdminId: Types.ObjectId | null = null;
const processedSubmissionNotificationCache = new LruCacheStore<{ notified: boolean }>({
  max: 10000,
  ttl: 24 * 60 * 60 * 1000
});

interface IExtendedAssessmentPayload extends IAssessmentAnswerKeyPayload {
  unitPackageId?: string | null;
  hasEssayQuestions: boolean;
  requiresTeacherReview?: boolean;
  timeLimitMinutes: number;
  titleAr: string;
  titleEn: string;
}

export class AssessmentsService {
  /**
   * Creates a new assessment in Admin Studio.
   * Scoped by unitPackageId, lectureId, curriculum, gradeLevel, academicTerm.
   * Strictly enforces graphCalculator: 'NONE' | 'DESMOS'.
   */
  async createAssessment(_adminId: string, dto: CreateAssessmentDto): Promise<IAssessmentDocument> {
    const totalPoints = dto.questions.reduce((sum, q) => sum + (q.points || 1), 0);
    const hasEssayQuestions = dto.questions.some((q) => q.question_type === 'ESSAY_PHOTO');

    // Normalize YouTube solution URLs if provided
    const sanitizedQuestions = dto.questions.map((q) => ({
      ...q,
      youtube_solution_url: validateAndNormalizeYouTubeUrl(q.youtube_solution_url)
    }));

    const assessment = await AssessmentModel.create({
      unit_package_id: (dto.unit_package_id && Types.ObjectId.isValid(dto.unit_package_id)) ? new Types.ObjectId(dto.unit_package_id) : null,
      lecture_id: (dto.lecture_id && Types.ObjectId.isValid(dto.lecture_id)) ? new Types.ObjectId(dto.lecture_id) : null,
      is_placement_test: dto.is_placement_test ?? false,
      is_free: dto.assessment_type === 'HOMEWORK' ? false : (dto.is_free ?? false),
      curriculum: dto.curriculum,
      grade_level: dto.grade_level,
      academic_term: dto.academic_term,
      title_ar: dto.title_ar,
      title_en: dto.title_en,
      assessment_type: dto.assessment_type,
      time_limit_minutes: dto.time_limit_minutes,
      is_multi_module: (dto as any).is_multi_module ?? false,
      module_1_time_minutes: (dto as any).module_1_time_minutes ?? null,
      module_2_time_minutes: (dto as any).module_2_time_minutes ?? null,
      pass_percentage: dto.pass_percentage ?? 60,
      min_expected_solve_sec: dto.min_expected_solve_sec,
      max_attempts: dto.max_attempts,
      available_from: dto.available_from ? new Date(dto.available_from) : null,
      available_until: dto.available_until ? new Date(dto.available_until) : null,
      graph_calculator: dto.graph_calculator,
      reference_sheet_url: dto.reference_sheet_url ?? null,
      extraction_source: dto.extraction_source ?? null,
      has_essay_questions: hasEssayQuestions,
      requires_teacher_review: dto.requires_teacher_review ?? (hasEssayQuestions || dto.assessment_type === 'HOMEWORK'),
      total_points: totalPoints,
      xp_reward: dto.xp_reward,
      is_published: dto.is_published !== undefined ? dto.is_published : (sanitizedQuestions.length > 0),
      questions: sanitizedQuestions
    });

    if (dto.unit_package_id) {
      await UnitPackageModel.findByIdAndUpdate(dto.unit_package_id, {
        $inc: { quizzes_count: 1 }
      });
    }

    if (dto.is_published) {
      publicCmsCache.clear();
    }

    // Notify eligible students when a new non-placement assessment is published
    if (assessment.is_published && !assessment.is_placement_test && mongoose.connection.readyState === 1) {
      try {
        let recipientIds: Types.ObjectId[] = [];
        if (assessment.unit_package_id && !assessment.is_free) {
          const activeSubs = await SubscriptionModel.find({
            unit_package_id: assessment.unit_package_id,
            subscription_status: 'ACTIVE',
            expires_at: { $gt: new Date() }
          })
            .select('student_id')
            .lean();
          recipientIds = activeSubs.map((s) => s.student_id as Types.ObjectId);
        } else {
          const compatibleCurrs = getCompatibleCurriculumsForQuery(assessment.curriculum);
          const students = await UserModel.find({
            role: ROLES.STUDENT,
            is_archived: { $ne: true },
            grade_level: assessment.grade_level,
            curriculum: { $in: compatibleCurrs }
          })
            .select('_id')
            .limit(500)
            .lean();
          recipientIds = students.map((s) => s._id as Types.ObjectId);
        }

        if (recipientIds.length > 0) {
          const payloads = recipientIds.map((rid) =>
            NotificationFactory.createNewAssessmentAlert({
              recipientId: rid,
              assessmentId: assessment._id,
              titleAr: assessment.title_ar,
              titleEn: assessment.title_en,
              assessmentType: assessment.assessment_type
            })
          );
          await notificationDispatchService.dispatchMany(payloads);
        }
      } catch (notifyErr) {
        console.warn('[AssessmentsService] Failed to notify students on new assessment:', notifyErr);
      }
    }

    return assessment;
  }

  /**
   * Safe Mid-Exam Editing & Automatic Regrading Pass (PATCH /api/v1/admin/assessments/:id)
   * If submissionsCount === 0: Allow full unrestricted structural edits.
   * If submissionsCount > 0: Block structural additions/deletions (400 ASSESSMENT_LOCKED_STRUCTURAL_CHANGE)
   * while allowing non-breaking typo fixes. If MCQ correct_option_index changed, trigger atomic auto-regrade.
   */
  private cloneExtractionSource(source: IExtractionSource | null | undefined): IExtractionSource | null {
    if (!source) return null;
    const plain: any =
      typeof (source as any).toObject === 'function'
        ? (source as any).toObject({ depopulate: true, getters: false, virtuals: false })
        : { ...source };
    if (!plain || typeof plain !== 'object') return null;
    return {
      file_url: plain.file_url,
      ...(Array.isArray(plain.file_urls) ? { file_urls: [...plain.file_urls] } : {}),
      ...(Array.isArray(plain.file_names) ? { file_names: [...plain.file_names] } : {}),
      public_id: plain.public_id ?? null,
      ...(Array.isArray(plain.public_ids) ? { public_ids: [...plain.public_ids] } : {}),
      resource_type: plain.resource_type,
      file_name: plain.file_name,
      file_type: plain.file_type,
      page_number: plain.page_number,
      total_pages: plain.total_pages,
      updated_at: plain.updated_at ?? null
    };
  }

  private collectExtractionPublicIds(source: IExtractionSource | null | undefined): string[] {
    const plain = this.cloneExtractionSource(source);
    if (!plain) return [];
    const ids: string[] = [];
    if (plain.public_id) ids.push(plain.public_id);
    if (Array.isArray(plain.public_ids)) {
      for (const id of plain.public_ids) {
        if (id) ids.push(id);
      }
    }
    return Array.from(new Set(ids));
  }

  private scheduleRemovedExtractionAssetCleanup(
    previous: IExtractionSource | null | undefined,
    next: IExtractionSource | null | undefined
  ): void {
    const prevPlain = this.cloneExtractionSource(previous);
    const prevIds = this.collectExtractionPublicIds(prevPlain);
    if (prevIds.length === 0) return;
    const nextIds = new Set(this.collectExtractionPublicIds(next));
    const removedIds = prevIds.filter((id) => !nextIds.has(id));
    if (removedIds.length === 0) return;
    const resourceType: 'raw' | 'image' =
      prevPlain?.resource_type === 'image' || prevPlain?.file_type === 'image' ? 'image' : 'raw';
    void CloudinarySignedUploadAdapter.deleteExtractionAssets(removedIds, resourceType);
  }

  /**
   * Lightweight teacher-only sync for assessment extraction source metadata (PDF/images on Cloudinary).
   * Works even before questions are added and never stores binary data in MongoDB.
   */
  async updateExtractionSource(
    assessmentId: string,
    extractionSource: IExtractionSource | null
  ): Promise<{ id: string; extraction_source: IExtractionSource | null }> {
    if (!Types.ObjectId.isValid(assessmentId)) {
      throw new AppError('Invalid assessment ID', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const existing = await AssessmentModel.findById(assessmentId).select('+extraction_source');
    if (!existing) {
      throw new AppError('Assessment not found', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    const previousSource = this.cloneExtractionSource(existing.extraction_source);
    existing.extraction_source = extractionSource;
    await existing.save();

    this.scheduleRemovedExtractionAssetCleanup(previousSource, extractionSource);

    return {
      id: existing._id.toString(),
      extraction_source: this.cloneExtractionSource(existing.extraction_source)
    };
  }

  async updateAssessment(_adminId: string, assessmentId: string, dto: UpdateAssessmentDto): Promise<IAssessmentDocument> {
    const assessment = await AssessmentModel.findById(assessmentId).select('+questions.correct_option_index +questions.accepted_answers +extraction_source');
    if (!assessment) {
      throw new AppError('Assessment not found', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    const previousExtractionSource = this.cloneExtractionSource(assessment.extraction_source);

    const submissionsCount = await SubmissionModel.countDocuments({ assessment_id: assessment._id });

    if (dto.questions !== undefined && dto.questions.length === 0) {
      throw new AppError(
        'لا يمكن حفظ الكويز بدون إضافة سؤال واحد على الأقل!',
        400,
        ERROR_CODES.VALIDATION_ERROR_400
      );
    }

    if (dto.is_published === true) {
      const qCount = dto.questions !== undefined ? dto.questions.length : (assessment.questions?.length || 0);
      if (qCount === 0) {
        throw new AppError(
          'لا يمكن تفعيل ونشر كويز فارغ! يرجى إضافة سؤال واحد على الأقل قبل النشر.',
          400,
          ERROR_CODES.VALIDATION_ERROR_400
        );
      }
    }

    if (submissionsCount === 0) {
      // Scenario A: Zero submissions -> Full unrestricted edits
      if (dto.title_ar !== undefined) assessment.title_ar = dto.title_ar;
      if (dto.title_en !== undefined) assessment.title_en = dto.title_en;
      if (dto.curriculum !== undefined) assessment.curriculum = dto.curriculum as any;
      if (dto.grade_level !== undefined) assessment.grade_level = dto.grade_level as any;
      if (dto.academic_term !== undefined) assessment.academic_term = dto.academic_term as any;
      if (dto.assessment_type !== undefined) assessment.assessment_type = dto.assessment_type as any;
      if (dto.time_limit_minutes !== undefined) assessment.time_limit_minutes = dto.time_limit_minutes;
      if ((dto as any).is_multi_module !== undefined) assessment.is_multi_module = (dto as any).is_multi_module;
      if ((dto as any).module_1_time_minutes !== undefined) assessment.module_1_time_minutes = (dto as any).module_1_time_minutes;
      if ((dto as any).module_2_time_minutes !== undefined) assessment.module_2_time_minutes = (dto as any).module_2_time_minutes;
      if ((dto as any).pass_percentage !== undefined) assessment.pass_percentage = (dto as any).pass_percentage;
      if (dto.min_expected_solve_sec !== undefined) assessment.min_expected_solve_sec = dto.min_expected_solve_sec;
      if (dto.max_attempts !== undefined) assessment.max_attempts = dto.max_attempts;
      if (dto.available_from !== undefined) assessment.available_from = dto.available_from ? new Date(dto.available_from) : null;
      if (dto.available_until !== undefined) assessment.available_until = dto.available_until ? new Date(dto.available_until) : null;
      if (dto.graph_calculator !== undefined) assessment.graph_calculator = dto.graph_calculator as any;
      if (dto.reference_sheet_url !== undefined) assessment.reference_sheet_url = dto.reference_sheet_url;
      if (dto.extraction_source !== undefined) assessment.extraction_source = dto.extraction_source;
      if ((dto as any).is_placement_test !== undefined) assessment.is_placement_test = (dto as any).is_placement_test;
      if ((dto as any).is_free !== undefined) {
        assessment.is_free = assessment.assessment_type === 'HOMEWORK' ? false : !!(dto as any).is_free;
      }
      if (dto.xp_reward !== undefined) assessment.xp_reward = dto.xp_reward;
      if (dto.is_published !== undefined) {
        assessment.is_published = dto.is_published;
      } else if (dto.questions && dto.questions.length > 0) {
        assessment.is_published = true;
      }
      if (dto.unit_package_id !== undefined) {
        assessment.unit_package_id = (dto.unit_package_id && Types.ObjectId.isValid(dto.unit_package_id)) ? new Types.ObjectId(dto.unit_package_id) : null;
      }
      if (dto.lecture_id !== undefined) {
        assessment.lecture_id = (dto.lecture_id && Types.ObjectId.isValid(dto.lecture_id)) ? new Types.ObjectId(dto.lecture_id) : null;
      }

      if (dto.questions) {
        const sanitizedQuestions = dto.questions.map((q) => {
          const rawId = (q as any)._id || (q as any).id;
          const validId = rawId && Types.ObjectId.isValid(rawId) ? new Types.ObjectId(rawId) : undefined;
          return {
            ...q,
            _id: validId,
            youtube_solution_url: validateAndNormalizeYouTubeUrl(q.youtube_solution_url)
          };
        });
        assessment.questions = sanitizedQuestions as unknown as IQuestionItem[];
        assessment.total_points = sanitizedQuestions.reduce((sum, q) => sum + (q.points || 1), 0);
        assessment.has_essay_questions = sanitizedQuestions.some((q) => q.question_type === 'ESSAY_PHOTO');
      }

      try {
        await assessment.save();
      } catch (saveErr: any) {
        if (saveErr && saveErr.name === 'VersionError') {
          return this.updateAssessment(_adminId, assessmentId, dto);
        }
        throw saveErr;
      }
      assessmentAnswerKeyCache.delete(assessmentId);
      publicCmsCache.clear();
      if (dto.extraction_source !== undefined) {
        this.scheduleRemovedExtractionAssetCleanup(previousExtractionSource, dto.extraction_source);
      }
      return assessment;
    }

    // Scenario B: submissionsCount > 0 -> Teacher is allowed to add/update questions, with auto-regrade if MCQ keys change
    let correctOptionIndexChanged = false;

    if (dto.questions) {
      // Check if any existing MCQ or INPUT_TEXT question had its answer key changed
      for (let i = 0; i < Math.min(dto.questions.length, assessment.questions.length); i++) {
        const incomingQ = dto.questions[i];
        const currentQ = assessment.questions[i];
        if (
          incomingQ &&
          currentQ &&
          incomingQ.question_type === 'MCQ' &&
          incomingQ.correct_option_index !== undefined &&
          incomingQ.correct_option_index !== currentQ.correct_option_index
        ) {
          correctOptionIndexChanged = true;
        }

        if (
          incomingQ &&
          currentQ &&
          incomingQ.question_type === 'INPUT_TEXT' &&
          incomingQ.accepted_answers !== undefined &&
          JSON.stringify(incomingQ.accepted_answers) !== JSON.stringify(currentQ.accepted_answers)
        ) {
          correctOptionIndexChanged = true;
        }
      }

      // Update questions array with normalized items
      const sanitizedQuestions = dto.questions.map((q) => {
        const rawId = (q as any)._id || (q as any).id;
        const validId = rawId && Types.ObjectId.isValid(rawId) ? new Types.ObjectId(rawId) : undefined;
        return {
          ...q,
          _id: validId,
          youtube_solution_url: validateAndNormalizeYouTubeUrl(q.youtube_solution_url)
        };
      });
      assessment.questions = sanitizedQuestions as unknown as IQuestionItem[];
      assessment.total_points = sanitizedQuestions.reduce((sum, q) => sum + (q.points || 1), 0);
      assessment.has_essay_questions = sanitizedQuestions.some((q) => q.question_type === 'ESSAY_PHOTO');
    }

    // Apply allowed metadata changes
    if (dto.title_ar !== undefined) assessment.title_ar = dto.title_ar;
    if (dto.title_en !== undefined) assessment.title_en = dto.title_en;
    if (dto.time_limit_minutes !== undefined) assessment.time_limit_minutes = dto.time_limit_minutes;
    if ((dto as any).is_multi_module !== undefined) assessment.is_multi_module = (dto as any).is_multi_module;
    if ((dto as any).module_1_time_minutes !== undefined) assessment.module_1_time_minutes = (dto as any).module_1_time_minutes;
    if ((dto as any).module_2_time_minutes !== undefined) assessment.module_2_time_minutes = (dto as any).module_2_time_minutes;
    if ((dto as any).pass_percentage !== undefined) assessment.pass_percentage = (dto as any).pass_percentage;
    if (dto.max_attempts !== undefined) assessment.max_attempts = dto.max_attempts;
    if (dto.available_from !== undefined) assessment.available_from = dto.available_from ? new Date(dto.available_from) : null;
    if (dto.available_until !== undefined) assessment.available_until = dto.available_until ? new Date(dto.available_until) : null;
    if (dto.graph_calculator !== undefined) assessment.graph_calculator = dto.graph_calculator as any;
    if (dto.reference_sheet_url !== undefined) assessment.reference_sheet_url = dto.reference_sheet_url;
    if (dto.extraction_source !== undefined) assessment.extraction_source = dto.extraction_source;
    if (dto.xp_reward !== undefined) assessment.xp_reward = dto.xp_reward;
    if (dto.is_published !== undefined) {
      assessment.is_published = dto.is_published;
    } else if (dto.questions && dto.questions.length > 0) {
      assessment.is_published = true;
    }
    if (dto.unit_package_id !== undefined) {
      assessment.unit_package_id = (dto.unit_package_id && Types.ObjectId.isValid(dto.unit_package_id)) ? new Types.ObjectId(dto.unit_package_id) : null;
    }
    if (dto.lecture_id !== undefined) {
      assessment.lecture_id = (dto.lecture_id && Types.ObjectId.isValid(dto.lecture_id)) ? new Types.ObjectId(dto.lecture_id) : null;
    }

    try {
      await assessment.save();
    } catch (saveErr: any) {
      if (saveErr && saveErr.name === 'VersionError') {
        return this.updateAssessment(_adminId, assessmentId, dto);
      }
      throw saveErr;
    }
    assessmentAnswerKeyCache.delete(assessmentId);
    publicCmsCache.clear();
    if (dto.extraction_source !== undefined) {
      this.scheduleRemovedExtractionAssetCleanup(previousExtractionSource, dto.extraction_source);
    }

    // Trigger atomic background re-grading pass if any MCQ answer key changed
    if (correctOptionIndexChanged) {
      await this.regradeExistingSubmissions(assessment);
    }

    return assessment;
  }

  /**
   * Executes fair automatic re-grading pass across all existing submissions.
   * Recalculates mcq_answers, mcq_auto_score, final_total_score, and adjusts student XP delta.
   */
  private async regradeExistingSubmissions(assessment: IAssessmentDocument): Promise<void> {
    const submissions = await SubmissionModel.find({ assessment_id: assessment._id });
    if (submissions.length === 0) return;

    // Create lookup map of questions
    const questionMap = new Map<string, IQuestionItem>();
    assessment.questions.forEach((q) => {
      if (q._id) {
        questionMap.set((q._id as Types.ObjectId).toString(), q);
      }
    });

    const textGrader = QuestionGraderFactory.getGrader('INPUT_TEXT');

    for (const sub of submissions) {
      let newMcqScore = 0;
      let newTextScore = 0;
      let answersModified = false;

      const updatedMcqAnswers: IMcqAnswer[] = (sub.mcq_answers || []).map((ans) => {
        const qId = ans.question_id ? ans.question_id.toString() : '';
        const q = qId ? questionMap.get(qId) : undefined;
        if (!q || q.question_type !== 'MCQ') return ans;

        const isCorrect = ans.selected_option_index === q.correct_option_index;
        const pointsEarned = isCorrect ? q.points : 0;

        if (ans.is_correct !== isCorrect || ans.points_earned !== pointsEarned) {
          answersModified = true;
        }

        newMcqScore += pointsEarned;
        return {
          question_id: ans.question_id,
          selected_option_index: ans.selected_option_index,
          is_correct: isCorrect,
          points_earned: pointsEarned
        };
      });

      const updatedTextAnswers: ITextAnswer[] = (sub.text_answers || []).map((ans) => {
        const qId = ans.question_id ? ans.question_id.toString() : '';
        const q = qId ? questionMap.get(qId) : undefined;
        if (!q || q.question_type !== 'INPUT_TEXT') return ans;

        const gradeRes = textGrader.grade(
          {
            questionId: q._id ? (q._id as Types.ObjectId).toString() : '',
            questionType: 'INPUT_TEXT',
            acceptedAnswers: q.accepted_answers,
            modelAnswerText: q.model_answer_text,
            points: q.points
          },
          { textAnswer: ans.text_answer }
        );

        if (ans.is_correct !== gradeRes.isCorrect || ans.points_earned !== gradeRes.pointsEarned) {
          answersModified = true;
        }

        newTextScore += gradeRes.pointsEarned;
        return {
          question_id: ans.question_id,
          text_answer: ans.text_answer,
          is_correct: gradeRes.isCorrect,
          points_earned: gradeRes.pointsEarned
        };
      });

      const totalAutoScore = newMcqScore + newTextScore;

      if (answersModified || sub.mcq_auto_score !== totalAutoScore || sub.final_total_score !== (totalAutoScore + sub.essay_manual_score)) {
        const oldScore = sub.final_total_score;
        const newTotalScore = totalAutoScore + sub.essay_manual_score;
        const scoreDelta = newTotalScore - oldScore;

        sub.mcq_answers = updatedMcqAnswers;
        sub.text_answers = updatedTextAnswers;
        sub.mcq_auto_score = totalAutoScore;
        sub.final_total_score = newTotalScore;
        await sub.save();

        // Adjust student XP delta fairly if results were published
        if (sub.result_visibility === 'PUBLISHED_TO_STUDENT_AND_PARENT' && scoreDelta !== 0) {
          const xpAdjustment = Math.round((scoreDelta / assessment.total_points) * assessment.xp_reward);
          if (xpAdjustment !== 0) {
            await UserModel.findByIdAndUpdate(sub.student_id, {
              $inc: { total_xp: xpAdjustment }
            });

            await GamificationLogModel.create({
              student_id: sub.student_id,
              xp_delta: xpAdjustment,
              action_type: xpAdjustment > 0 ? 'TEACHER_BONUS' : 'TEACHER_PENALTY',
              reference_id: assessment._id,
              reason_note: `Auto-regrade adjustment on "${assessment.title_ar}" due to exam answer key update`
            });
          }
        }
      }
    }
  }

  /**
   * Starts an assessment attempt, creates an IN_PROGRESS submission, and returns the sanitized bundle.
   * Zero Answer Leakage Projection: strips correct_option_index, model_answer_text, youtube_solution_url.
   */
  async startAndCacheAssessment(
    studentId: string,
    userRole: UserRole,
    assessmentId: string,
    clientStartedAt?: string
  ): Promise<IStartAssessmentResponse> {
    const assessment = await AssessmentModel.findById(assessmentId);
    if (!assessment) {
      throw new AppError('Assessment not found', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }
    if (!assessment.questions || assessment.questions.length === 0) {
      throw new AppError(
        'عذراً، هذا التقييم قيد الإعداد والمراجعة حالياً من قِبل المعلمة ولا توجد أسئلة مضافة بعد.',
        400,
        ERROR_CODES.VALIDATION_ERROR_400
      );
    }
    if (!assessment) {
      throw new AppError('Assessment not found', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    if (!assessment.is_published && userRole !== ROLES.SUPER_ADMIN) {
      throw new AppError('This assessment is not currently available', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    // Strict Grade-Level Isolation: Student can ONLY access and start exams for their compatible track/grade (or explicitly subscribed units)
    if (!assessment.is_placement_test && userRole === ROLES.STUDENT) {
      const student = await UserModel.findById(studentId).select('grade_level curriculum');
      if (student && student.grade_level && assessment.grade_level && !isAcademicTrackCompatible(student.curriculum, student.grade_level, assessment.curriculum, assessment.grade_level)) {
        const hasActiveUnitSub = assessment.unit_package_id
          ? await SubscriptionModel.exists({
              student_id: new Types.ObjectId(studentId),
              unit_package_id: assessment.unit_package_id,
              subscription_status: 'ACTIVE'
            })
          : null;
        if (!hasActiveUnitSub) {
          throw new AppError(
            'عذراً، هذا الاختبار مخصص لصف دراسي آخر فقط ولا يمكنك الوصول إليه.',
            403,
            ERROR_CODES.FORBIDDEN_403
          );
        }
      }
    }

    // Availability dates check (Strict Window Enforcement - 403 Forbidden)
    const now = new Date();
    if (assessment.available_from && now < assessment.available_from) {
      throw new AppError('This assessment is not open yet', 403, ERROR_CODES.ASSESSMENT_NOT_STARTED_YET);
    }
    if (assessment.available_until && now > assessment.available_until) {
      throw new AppError('This assessment deadline has passed', 403, ERROR_CODES.ASSESSMENT_EXPIRED);
    }

    // Subscription authorization check for curriculum units
    if (!assessment.is_placement_test && !assessment.is_free && assessment.unit_package_id) {
      if (userRole !== ROLES.SUPER_ADMIN) {
        const sub = await SubscriptionModel.findOne({
          student_id: new Types.ObjectId(studentId),
          unit_package_id: assessment.unit_package_id,
          subscription_status: 'ACTIVE'
        }).lean();

        if (!sub) {
          throw new AppError(
            'عذراً، هذا الاختبار خاص بطلاب الوحدة المشتركين فقط. يرجى تفعيل اشتراك الوحدة للوصول إلى الاختبار.',
            403,
            ERROR_CODES.NO_ACTIVE_SUBSCRIPTION_403
          );
        }
      }
    }

    // General assessment authorization check: Must have ANY active subscription (whether FULL or ASSESSMENTS_ONLY)
    if (!assessment.is_placement_test && !assessment.is_free && !assessment.unit_package_id) {
      if (userRole !== ROLES.SUPER_ADMIN) {
        const student = await UserModel.findById(studentId).select('has_active_subscription');
        const hasActiveSub = student?.has_active_subscription || (await SubscriptionModel.exists({
          student_id: new Types.ObjectId(studentId),
          subscription_status: 'ACTIVE'
        }));

        if (!hasActiveSub) {
          throw new AppError(
            'عذراً، هذا الاختبار متاح فقط للطلاب أصحاب الاشتراكات النشطة بالمنصة.',
            403,
            ERROR_CODES.NO_ACTIVE_SUBSCRIPTION_403
          );
        }
      }
    }

    // Check if an IN_PROGRESS submission already exists for this student & assessment
    let submission = await SubmissionModel.findOne({
      assessment_id: assessment._id,
      student_id: new Types.ObjectId(studentId),
      sync_queue_status: 'IN_PROGRESS'
    });

    if (submission) {
      const expiredUpdate = resolveExpiredSubmissionUpdate(submission, assessment, now);
      if (expiredUpdate) {
        // Expired in-progress attempt -> finalize cleanly with accurate result_visibility
        submission.sync_queue_status = expiredUpdate.sync_queue_status;
        submission.server_received_at = expiredUpdate.server_received_at;
        submission.client_submitted_at = expiredUpdate.client_submitted_at;
        submission.elapsed_time_sec = expiredUpdate.elapsed_time_sec;
        submission.result_visibility = expiredUpdate.result_visibility;
        submission.graded_at = expiredUpdate.graded_at ?? undefined;
        await submission.save();
        submission = null;
      }
    }

    const serverStartedAt = new Date();
    const isResumed = Boolean(submission);

    if (!submission) {
      // Check maximum attempts (Strict Max Attempts Guard - 403 Forbidden)
      const completedAttempts = await SubmissionModel.countDocuments({
        assessment_id: assessment._id,
        student_id: new Types.ObjectId(studentId),
        sync_queue_status: 'SYNCED_ONLINE'
      });

      if (completedAttempts >= assessment.max_attempts && userRole !== ROLES.SUPER_ADMIN) {
        const lastCompleted = await SubmissionModel.findOne({
          assessment_id: assessment._id,
          student_id: new Types.ObjectId(studentId),
          sync_queue_status: 'SYNCED_ONLINE'
        }).sort({ attempt_number: -1, createdAt: -1 }).lean();

        throw new AppError(
          `Maximum attempts exceeded (${assessment.max_attempts} attempts allowed)`,
          403,
          ERROR_CODES.MAX_ATTEMPTS_EXCEEDED,
          {
            completedAttempts,
            maxAttempts: assessment.max_attempts,
            latestSubmissionId: lastCompleted ? lastCompleted._id.toString() : null
          }
        );
      }

      // Find the highest existing attempt number to prevent unique compound index collision
      const lastAttempt = await SubmissionModel.findOne({
        assessment_id: assessment._id,
        student_id: new Types.ObjectId(studentId)
      }).sort({ attempt_number: -1 }).lean();

      const nextAttemptNumber = lastAttempt ? lastAttempt.attempt_number + 1 : 1;

      // Create an IN_PROGRESS submission record with UUIDv4 idempotency key
      const idempotencyKey = crypto.randomUUID();

      submission = await SubmissionModel.create({
        idempotency_key: idempotencyKey,
        assessment_id: assessment._id,
        student_id: new Types.ObjectId(studentId),
        unit_package_id: assessment.unit_package_id ?? null,
        attempt_number: nextAttemptNumber,
        is_offline_cached: false,
        sync_queue_status: 'IN_PROGRESS',
        offline_disconnect_count: 0,
        server_started_at: serverStartedAt,
        client_started_at: clientStartedAt ? new Date(clientStartedAt) : serverStartedAt,
        elapsed_time_sec: 0,
        is_suspicious_fast_solve: false,
        clock_tamper_detected: false,
        mcq_answers: [],
        text_answers: [],
        uploaded_solution_imgs: [],
        result_visibility: 'HIDDEN_PENDING_TEACHER',
        mcq_auto_score: 0,
        essay_manual_score: 0,
        final_total_score: 0,
        custom_mistake_cases: []
      });
    }

    // Zero Answer Leakage Projection + Canonical Student DTO Normalization
    const sanitizedAssessment = await AssessmentModel.findById(assessmentId)
      .select('-questions.correct_option_index -questions.accepted_answers -questions.model_answer_text -questions.youtube_solution_url')
      .lean();

    const requiresDesmos = sanitizedAssessment?.graph_calculator === 'DESMOS';
    const normalizedAssessment = sanitizedAssessment
      ? {
          ...sanitizedAssessment,
          questions: (sanitizedAssessment.questions || []).map((q: any, idx: number) =>
            toSanitizedStudentQuestionDto(q, idx, requiresDesmos)
          )
        }
      : sanitizedAssessment;

    const savedMcqAnswers: Record<string, number> = {};
    for (const ans of (submission.mcq_answers || []) as any[]) {
      if (ans?.question_id !== undefined && ans.selected_option_index !== undefined && ans.selected_option_index !== null) {
        savedMcqAnswers[ans.question_id.toString()] = Number(ans.selected_option_index);
      }
    }
    const savedTextAnswers: Record<string, string> = {};
    for (const ans of (submission.text_answers || []) as any[]) {
      if (ans?.question_id !== undefined && typeof ans.text_answer === 'string') {
        savedTextAnswers[ans.question_id.toString()] = ans.text_answer;
      }
    }
    const savedSolutionImages = ((submission.uploaded_solution_imgs || []) as any[]).map((img) => ({
      questionId: img.question_id ? img.question_id.toString() : undefined,
      imageUrl: img.image_url,
      rotationDeg: Number(img.rotation_deg ?? 0) || 0,
      sizeKb: img.size_kb
    }));

    return {
      assessment: (normalizedAssessment as unknown) as Partial<IAssessmentDocument>,
      submissionId: submission._id.toString(),
      idempotencyKey: submission.idempotency_key,
      attemptNumber: submission.attempt_number,
      serverStartedAt: submission.server_started_at || serverStartedAt,
      isResumed,
      savedMcqAnswers,
      savedTextAnswers,
      savedSolutionImages
    };
  }

  /**
   * Resolves and caches the assessment answer key payload used by auto-grading and draft saving.
   */
  private async getOrLoadAssessmentAnswerKeyPayload(assessmentId: string): Promise<IExtendedAssessmentPayload> {
    let cachedPayload = assessmentAnswerKeyCache.get(assessmentId) as IExtendedAssessmentPayload | undefined;
    if (cachedPayload) {
      return cachedPayload;
    }

    const assessment = await AssessmentModel.findById(assessmentId)
      .select('+questions.correct_option_index +questions.accepted_answers +questions.model_answer_text')
      .lean();

    if (!assessment) {
      throw new AppError('Assessment not found', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    cachedPayload = {
      assessmentId: assessment._id.toString(),
      unitPackageId: assessment.unit_package_id ? assessment.unit_package_id.toString() : null,
      assessmentType: assessment.assessment_type,
      minExpectedSolveSec: assessment.min_expected_solve_sec,
      timeLimitMinutes: assessment.time_limit_minutes || 30,
      totalPoints: assessment.total_points,
      xpReward: assessment.xp_reward,
      hasEssayQuestions: assessment.has_essay_questions,
      requiresTeacherReview: !!assessment.requires_teacher_review,
      titleAr: assessment.title_ar,
      titleEn: assessment.title_en,
      isMultiModule: !!assessment.is_multi_module,
      module1TimeMinutes: assessment.module_1_time_minutes ?? undefined,
      module2TimeMinutes: assessment.module_2_time_minutes ?? undefined,
      questions: assessment.questions.map((q) => ({
        questionId: q._id ? (q._id as Types.ObjectId).toString() : '',
        questionType: q.question_type,
        correctOptionIndex: q.correct_option_index,
        acceptedAnswers: q.accepted_answers || [],
        modelAnswerText: q.model_answer_text || '',
        points: q.points,
        moduleIndex: (q.module_index as 1 | 2) || 1
      }))
    };

    assessmentAnswerKeyCache.set(assessmentId, cachedPayload);
    return cachedPayload;
  }

  /**
   * Auto-grades supplied MCQ and INPUT_TEXT answers against the assessment answer key.
   */
  private autoGradeAnswers(
    cachedPayload: IExtendedAssessmentPayload,
    mcqInputs: Array<{ question_id: string; selected_option_index: number }> = [],
    textInputs: Array<{ question_id: string; text_answer: string }> = []
  ): {
    gradedMcqAnswers: IMcqAnswer[];
    gradedTextAnswers: ITextAnswer[];
    mcqAutoScore: number;
    textAutoScore: number;
    totalAutoScore: number;
  } {
    const questionLookup = new Map(cachedPayload.questions.map((q) => [q.questionId, q]));
    const mcqGrader = QuestionGraderFactory.getGrader('MCQ');
    const textGrader = QuestionGraderFactory.getGrader('INPUT_TEXT');

    let mcqAutoScore = 0;
    const gradedMcqAnswers: IMcqAnswer[] = mcqInputs.map((ans) => {
      const q = questionLookup.get(ans.question_id);
      if (!q) {
        return {
          question_id: new Types.ObjectId(ans.question_id),
          selected_option_index: ans.selected_option_index,
          is_correct: false,
          points_earned: 0
        };
      }
      const gradeRes = mcqGrader.grade(q, { selectedOptionIndex: ans.selected_option_index });
      mcqAutoScore += gradeRes.pointsEarned;
      return {
        question_id: new Types.ObjectId(ans.question_id),
        selected_option_index: ans.selected_option_index,
        is_correct: gradeRes.isCorrect,
        points_earned: gradeRes.pointsEarned
      };
    });

    let textAutoScore = 0;
    const gradedTextAnswers: ITextAnswer[] = textInputs.map((ans) => {
      const q = questionLookup.get(ans.question_id);
      if (!q) {
        return {
          question_id: new Types.ObjectId(ans.question_id),
          text_answer: ans.text_answer,
          is_correct: false,
          points_earned: 0
        };
      }
      const gradeRes = textGrader.grade(q, { textAnswer: ans.text_answer });
      textAutoScore += gradeRes.pointsEarned;
      return {
        question_id: new Types.ObjectId(ans.question_id),
        text_answer: ans.text_answer,
        is_correct: gradeRes.isCorrect,
        points_earned: gradeRes.pointsEarned
      };
    });

    return {
      gradedMcqAnswers,
      gradedTextAnswers,
      mcqAutoScore,
      textAutoScore,
      totalAutoScore: mcqAutoScore + textAutoScore
    };
  }

  /**
   * Saves in-progress draft answers on the active IN_PROGRESS stub so server-side timeout
   * or device switching never loses answered questions.
   */
  async saveDraftAnswers(
    studentId: string,
    assessmentId: string,
    payload: {
      idempotency_key?: string;
      mcq_answers?: Array<{ question_id: string; selected_option_index: number }>;
      text_answers?: Array<{ question_id: string; text_answer: string }>;
      uploaded_solution_imgs?: Array<{ question_id?: string; image_url: string; size_kb?: number; rotation_deg?: number }>;
      elapsed_time_sec?: number;
    }
  ): Promise<{ saved: boolean; submissionId?: string }> {
    if (!Types.ObjectId.isValid(assessmentId) || !Types.ObjectId.isValid(studentId)) {
      return { saved: false };
    }

    const query: Record<string, any> = {
      assessment_id: new Types.ObjectId(assessmentId),
      student_id: new Types.ObjectId(studentId),
      sync_queue_status: 'IN_PROGRESS'
    };
    if (payload.idempotency_key) {
      query.idempotency_key = payload.idempotency_key;
    }

    const activeStub = await SubmissionModel.findOne(query);
    if (!activeStub) {
      return { saved: false };
    }

    const cachedPayload = await this.getOrLoadAssessmentAnswerKeyPayload(assessmentId);
    const validMcq = (payload.mcq_answers || []).filter(
      (a) => a && a.question_id && Types.ObjectId.isValid(a.question_id)
    );
    const validText = (payload.text_answers || []).filter(
      (a) => a && a.question_id && Types.ObjectId.isValid(a.question_id)
    );

    const { gradedMcqAnswers, gradedTextAnswers, totalAutoScore } = this.autoGradeAnswers(
      cachedPayload,
      validMcq,
      validText
    );

    const safeImgs = (payload.uploaded_solution_imgs || [])
      .filter((img) => img && typeof img.image_url === 'string' && img.image_url.trim())
      .map((img) => ({
        question_id: img.question_id && Types.ObjectId.isValid(img.question_id) ? new Types.ObjectId(img.question_id) : undefined,
        image_url: img.image_url,
        size_kb: img.size_kb,
        rotation_deg: img.rotation_deg ?? 0
      }));

    const elapsedSec = Math.max(
      Number(activeStub.elapsed_time_sec) || 0,
      Math.max(0, Math.round(Number(payload.elapsed_time_sec) || 0))
    );

    await SubmissionModel.updateOne(
      { _id: activeStub._id, sync_queue_status: 'IN_PROGRESS' },
      {
        $set: {
          mcq_answers: gradedMcqAnswers,
          text_answers: gradedTextAnswers,
          uploaded_solution_imgs: safeImgs,
          mcq_auto_score: totalAutoScore,
          final_total_score: totalAutoScore,
          elapsed_time_sec: elapsedSec
        }
      }
    );

    return { saved: true, submissionId: activeStub._id.toString() };
  }

  /**
   * Syncs and grades an assessment submission (500-Concurrent Request Spike Shield).
   * Reads from RAM LRU Cache (10m TTL), verifies anti-cheat monotonic timing,
   * performs auto-grading, and atomically saves the submission.
   */
  async syncSubmission(
    studentId: string,
    assessmentId: string,
    dto: SubmissionSyncDto
  ): Promise<ISyncSubmissionResponse> {
    const cachedPayload = await this.getOrLoadAssessmentAnswerKeyPayload(assessmentId);

    // 2. High-Speed Atomic Assessment Processing (Single DB Round-Trip Architecture)
    const serverReceivedAt = new Date();
    const serverStartedAt = new Date(dto.client_started_at);

    // 3. Monotonic Timing & Anti-Cheat Audit
    // 3.5 Enforce all questions answered (MCQ choice, text input, or uploaded solution image)
    const answeredIds = new Set([
      ...(dto.mcq_answers || []).map((a) => a.question_id.toString()),
      ...(dto.text_answers || []).filter((a) => a.text_answer && a.text_answer.trim()).map((a) => a.question_id.toString()),
      ...(dto.uploaded_solution_imgs || []).map((img) => (img.question_id ? img.question_id.toString() : ''))
    ]);
    const missingQuestions = cachedPayload.questions.filter((q) => !answeredIds.has(q.questionId));
    if (missingQuestions.length > 0 && !dto.is_auto_submit && dto.elapsed_time_sec < cachedPayload.timeLimitMinutes * 60) {
      throw new AppError(
        'لا يمكن تسليم الامتحان أو الواجب بوجود أسئلة غير مجاب عنها! يرجى حل كافة الأسئلة قبل التسليم.',
        400,
        ERROR_CODES.VALIDATION_ERROR_400
      );
    }

    const timingAuditStrategy = new MonotonicTimingAuditStrategy();
    const auditResult = timingAuditStrategy.audit({
      elapsedTimeSec: dto.elapsed_time_sec,
      minExpectedSolveSec: cachedPayload.minExpectedSolveSec,
      serverStartedAt,
      serverReceivedAt,
      isOfflineSynced: dto.is_offline_cached
    });

    // 4. Auto-Grade MCQs & Text Answers via QuestionGraderFactory
    const { gradedMcqAnswers, gradedTextAnswers, totalAutoScore } = this.autoGradeAnswers(
      cachedPayload,
      dto.mcq_answers || [],
      dto.text_answers || []
    );

    // 5. Result Visibility & Gamification Logic
    // If the quiz contains essay questions, it MUST wait for teacher review.
    // If all questions are MCQ or INPUT_TEXT, teacher's requires_teacher_review option determines visibility.
    const hasEssay = cachedPayload.hasEssayQuestions || cachedPayload.questions.some((q) => q.questionType === 'ESSAY_PHOTO');
    const requiresReview = hasEssay || !!cachedPayload.requiresTeacherReview;
    const resultVisibility: 'HIDDEN_PENDING_TEACHER' | 'PUBLISHED_TO_STUDENT_AND_PARENT' =
      requiresReview ? 'HIDDEN_PENDING_TEACHER' : 'PUBLISHED_TO_STUDENT_AND_PARENT';

    let xpAwarded = 0;
    if (resultVisibility === 'PUBLISHED_TO_STUDENT_AND_PARENT') {
      const scorePercentage = cachedPayload.totalPoints > 0 ? (totalAutoScore / cachedPayload.totalPoints) * 100 : 0;
      const xpStrategy = new QuizPassedXpStrategy();
      xpAwarded = xpStrategy.calculateDelta({
        baseXpReward: cachedPayload.xpReward || 30,
        scorePercentage,
        isSuspiciousFastSolve: auditResult.isSuspiciousFastSolve,
        clockTamperDetected: auditResult.clockTamperDetected
      });
      if (xpAwarded > 0) {
        await UserModel.findByIdAndUpdate(studentId, {
          $inc: { total_xp: xpAwarded }
        });
        await GamificationLogModel.create({
          student_id: new Types.ObjectId(studentId),
          xp_delta: xpAwarded,
          action_type: 'QUIZ_PASSED',
          reason_note: `Auto-published assessment "${cachedPayload.titleAr}"`
        });
      }
    }

    const shouldDispatchNotifications = !processedSubmissionNotificationCache.has(dto.idempotency_key);
    const finalTotalScore = totalAutoScore; // essay_manual_score = 0 until reviewed

    // 6. 1 DB Round-Trip Atomic Upsert (Single Atomic Operation for 100% Race-Condition Immunity)
    let submission: any;
    try {
      submission = await SubmissionModel.findOneAndUpdate(
        {
          student_id: new Types.ObjectId(studentId),
          assessment_id: new Types.ObjectId(assessmentId),
          idempotency_key: dto.idempotency_key
        },
        {
          $setOnInsert: {
            student_id: new Types.ObjectId(studentId),
            assessment_id: new Types.ObjectId(assessmentId),
            idempotency_key: dto.idempotency_key,
            unit_package_id: cachedPayload.unitPackageId ? new Types.ObjectId(cachedPayload.unitPackageId) : null,
            attempt_number: (dto as any).attempt_number || 1,
            server_started_at: serverStartedAt,
            client_started_at: new Date(dto.client_started_at),
            is_offline_cached: dto.is_offline_cached,
            custom_mistake_cases: []
          },
          $set: {
            sync_queue_status: 'SYNCED_ONLINE',
            reconnect_sync_at: dto.is_offline_cached ? new Date() : null,
            offline_disconnect_count: dto.offline_disconnect_count,
            client_submitted_at: new Date(dto.client_submitted_at),
            server_received_at: serverReceivedAt,
            elapsed_time_sec: dto.elapsed_time_sec,
            is_suspicious_fast_solve: auditResult.isSuspiciousFastSolve,
            clock_tamper_detected: auditResult.clockTamperDetected,
            mcq_answers: gradedMcqAnswers,
            text_answers: gradedTextAnswers,
            uploaded_solution_imgs: dto.uploaded_solution_imgs.map((img) => ({
              question_id: img.question_id && Types.ObjectId.isValid(img.question_id) ? new Types.ObjectId(img.question_id) : undefined,
              image_url: img.image_url,
              size_kb: img.size_kb,
              rotation_deg: img.rotation_deg ?? 0
            })),
            result_visibility: resultVisibility,
            graded_at: resultVisibility === 'PUBLISHED_TO_STUDENT_AND_PARENT' ? new Date() : null,
            mcq_auto_score: totalAutoScore,
            essay_manual_score: 0,
            final_total_score: finalTotalScore
          }
        },
        {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true
        }
      ).lean();
    } catch (err: any) {
      if (err.code === 11000) {
        // Fallback for attempt number collision or parallel race:
        const existing = await SubmissionModel.findOne({
          student_id: new Types.ObjectId(studentId),
          idempotency_key: dto.idempotency_key
        }).lean();
        if (existing) {
          submission = existing;
        } else {
          const lastAttempt = await SubmissionModel.findOne({
            student_id: new Types.ObjectId(studentId),
            assessment_id: new Types.ObjectId(assessmentId)
          }).sort({ attempt_number: -1 }).lean();
          const nextAttempt = (lastAttempt?.attempt_number ?? 0) + 1;
          submission = await SubmissionModel.create({
            idempotency_key: dto.idempotency_key,
            assessment_id: new Types.ObjectId(assessmentId),
            student_id: new Types.ObjectId(studentId),
            unit_package_id: cachedPayload.unitPackageId && Types.ObjectId.isValid(cachedPayload.unitPackageId) ? new Types.ObjectId(cachedPayload.unitPackageId) : null,
            attempt_number: nextAttempt,
            is_offline_cached: dto.is_offline_cached,
            sync_queue_status: 'SYNCED_ONLINE',
            reconnect_sync_at: dto.is_offline_cached ? new Date() : null,
            offline_disconnect_count: dto.offline_disconnect_count,
            server_started_at: serverStartedAt,
            client_started_at: new Date(dto.client_started_at),
            client_submitted_at: new Date(dto.client_submitted_at),
            server_received_at: serverReceivedAt,
            elapsed_time_sec: dto.elapsed_time_sec,
            is_suspicious_fast_solve: auditResult.isSuspiciousFastSolve,
            clock_tamper_detected: auditResult.clockTamperDetected,
            mcq_answers: gradedMcqAnswers,
            text_answers: gradedTextAnswers,
            uploaded_solution_imgs: dto.uploaded_solution_imgs.map((img) => ({
              question_id: img.question_id && Types.ObjectId.isValid(img.question_id) ? new Types.ObjectId(img.question_id) : undefined,
              image_url: img.image_url,
              size_kb: img.size_kb,
              rotation_deg: img.rotation_deg ?? 0
            })),
            result_visibility: resultVisibility,
            graded_at: resultVisibility === 'PUBLISHED_TO_STUDENT_AND_PARENT' ? new Date() : null,
            mcq_auto_score: totalAutoScore,
            essay_manual_score: 0,
            final_total_score: finalTotalScore,
            custom_mistake_cases: []
          });
        }
      } else {
        throw err;
      }
    }

    // Await bounded instant DB + Web Push notifications BEFORE returning (Vercel Serverless safe)
    if (shouldDispatchNotifications) {
      processedSubmissionNotificationCache.set(dto.idempotency_key, { notified: true });
      try {
        const studentUser = await UserModel.findById(studentId).select('full_name student_code parent_phone').lean();
        const sName = studentUser?.full_name || 'طالب';

        if (!cachedSuperAdminId) {
          const adminUser = await UserModel.findOne({ role: ROLES.SUPER_ADMIN }).select('_id').lean();
          if (adminUser) {
            cachedSuperAdminId = adminUser._id as Types.ObjectId;
          }
        }

        const tasks: Promise<unknown>[] = [];

        if (cachedSuperAdminId) {
          tasks.push(
            notificationDispatchService.dispatchOne(
              NotificationFactory.createAdminSubmissionReceivedAlert({
                adminId: cachedSuperAdminId,
                studentName: sName,
                studentCode: studentUser?.student_code,
                assessmentId,
                assessmentTitleAr: cachedPayload.titleAr,
                assessmentTitleEn: cachedPayload.titleEn
              })
            )
          );
        }

        if (studentUser) {
          const matchedParentIds = await findMatchingParentUserIds(studentUser as any);
          for (const parentId of matchedParentIds) {
            tasks.push(
              notificationDispatchService.dispatchOne(
                NotificationFactory.createParentSubmissionReceivedAlert({
                  recipientId: parentId,
                  studentName: sName,
                  assessmentTitleAr: cachedPayload.titleAr,
                  assessmentTitleEn: cachedPayload.titleEn
                })
              )
            );
          }
        }

        await Promise.allSettled(tasks);
      } catch (alertErr) {
        console.warn('Failed to dispatch instant submission alert:', alertErr);
      }
    }

    const isResultPublished = submission.result_visibility === 'PUBLISHED_TO_STUDENT_AND_PARENT';

    return {
      submissionId: (submission._id as Types.ObjectId).toString(),
      idempotencyKey: submission.idempotency_key,
      syncQueueStatus: 'SYNCED_ONLINE',
      resultVisibility: submission.result_visibility,
      mcqAutoScore: isResultPublished ? totalAutoScore : null,
      finalTotalScore: isResultPublished ? finalTotalScore : null,
      isSuspiciousFastSolve: auditResult.isSuspiciousFastSolve,
      clockTamperDetected: auditResult.clockTamperDetected,
      xpAwarded
    };
  }

  /**
   * Deletes an assessment and decrements quizzes_count on parent unit package
   */
  async deleteAssessment(assessmentId: string): Promise<void> {
    const deleteQuery = AssessmentModel.findByIdAndDelete(assessmentId);
    const assessment =
      deleteQuery && typeof (deleteQuery as any).select === 'function'
        ? await (deleteQuery as any).select('+extraction_source')
        : await deleteQuery;
    if (!assessment) {
      throw new AppError('Assessment not found', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    await SubmissionModel.deleteMany({ assessment_id: assessment._id });

    if (assessment.unit_package_id) {
      await UnitPackageModel.findByIdAndUpdate(assessment.unit_package_id, {
        $inc: { quizzes_count: -1 }
      });
    }

    this.scheduleRemovedExtractionAssetCleanup(assessment.extraction_source, null);
    assessmentAnswerKeyCache.delete(assessmentId);
    publicCmsCache.clear();
  }

  /**
   * Toggles the is_free status of an assessment (excluding HOMEWORK)
   */
  async toggleAssessmentFree(assessmentId: string): Promise<IAssessmentDocument> {
    if (!Types.ObjectId.isValid(assessmentId)) {
      throw new AppError('Invalid assessment ID', 400, ERROR_CODES.BAD_REQUEST_400);
    }
    const assessment = await AssessmentModel.findById(assessmentId);
    if (!assessment) {
      throw new AppError('Assessment not found', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    if (assessment.assessment_type === 'HOMEWORK') {
      throw new AppError('لا يمكن جعل الواجب المنزلي محتوى مجانياً، الواجبات خاصة دائماً بالمشتركين', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    assessment.is_free = !assessment.is_free;
    await assessment.save();

    assessmentAnswerKeyCache.delete(assessmentId);
    publicCmsCache.clear();
    return assessment;
  }

  /**
   * Lists assessments with optional filters and strict grade-level isolation for students
   */
  async getAssessments(query: {
    unitPackageId?: string;
    lectureId?: string;
    curriculum?: string;
    gradeLevel?: string;
    academicTerm?: string;
    isPublished?: boolean;
    studentId?: string;
  }, isSuperAdmin = false): Promise<Partial<IAssessmentDocument>[]> {
    const filter: Record<string, any> = {};
    const andConditions: Record<string, any>[] = [];

    if (query.unitPackageId && Types.ObjectId.isValid(query.unitPackageId)) {
      filter.unit_package_id = new Types.ObjectId(query.unitPackageId);
    }
    if (query.lectureId && Types.ObjectId.isValid(query.lectureId)) {
      filter.lecture_id = new Types.ObjectId(query.lectureId);
    }
    if (!isSuperAdmin) {
      filter.is_published = true;
      filter['questions.0'] = { $exists: true };
    }

    if (query.studentId && !isSuperAdmin) {
      if (Types.ObjectId.isValid(query.studentId)) {
        const [student, activeSubs] = await Promise.all([
          UserModel.findById(query.studentId).select('grade_level curriculum').lean(),
          SubscriptionModel.find({
            student_id: query.studentId,
            subscription_status: 'ACTIVE',
            $or: [{ expires_at: { $gt: new Date() } }, { expires_at: null }, { expires_at: { $exists: false } }]
          }).select('unit_package_id').lean()
        ]);
        const subscribedUnitIds = activeSubs.map((s: any) => s.unit_package_id).filter(Boolean);

        const gradeScope: Record<string, any> = {};
        if (student && student.grade_level) {
          gradeScope.grade_level = student.grade_level;
          if (student.curriculum) {
            const compat = getCompatibleCurriculumsForQuery(student.curriculum, student.grade_level);
            gradeScope.curriculum = compat.length > 1 ? { $in: compat } : (compat[0] || student.curriculum);
          }
        }
        if (query.academicTerm) {
          gradeScope.$or = [
            { academic_term: query.academicTerm },
            { academic_term: { $exists: false } },
            { academic_term: null },
            { academic_term: 'ALL_TERMS' }
          ];
        }

        if (subscribedUnitIds.length > 0 && Object.keys(gradeScope).length > 0) {
          andConditions.push({
            $or: [
              gradeScope,
              { unit_package_id: { $in: subscribedUnitIds } }
            ]
          });
        } else if (Object.keys(gradeScope).length > 0) {
          Object.assign(filter, gradeScope);
        }
      }
    } else {
      if (query.gradeLevel) filter.grade_level = query.gradeLevel;
      if (query.curriculum) filter.curriculum = query.curriculum;
      if (query.academicTerm) {
        andConditions.push({
          $or: [
            { academic_term: query.academicTerm },
            { academic_term: { $exists: false } },
            { academic_term: null },
            { academic_term: 'ALL_TERMS' }
          ]
        });
      }
    }

    if (andConditions.length > 0) {
      filter.$and = andConditions;
    }

    const queryBuilder = AssessmentModel.find(filter)
      .populate('unit_package_id', 'title_ar title_en order_index')
      .populate('lecture_id', 'lecture_title_ar lecture_title_en order_index')
      .sort({ createdAt: -1 });

    if (!isSuperAdmin) {
      queryBuilder.select('-questions.correct_option_index -questions.accepted_answers -questions.model_answer_text -questions.youtube_solution_url -extraction_source');
      return (await queryBuilder.lean()) as any;
    }

    queryBuilder.select('+questions.correct_option_index +questions.accepted_answers +questions.model_answer_text +questions.youtube_solution_url +extraction_source');
    const assessmentDocs = await queryBuilder.lean();
    if (assessmentDocs.length === 0) return [];

    const assessmentIds = assessmentDocs.map((a: any) => a._id);
    const counts = await SubmissionModel.aggregate([
      { $match: { assessment_id: { $in: assessmentIds } } },
      { $group: { _id: '$assessment_id', count: { $sum: 1 } } }
    ]);
    const countMap = new Map(counts.map((c: any) => [c._id.toString(), c.count]));

    return assessmentDocs.map((a: any) => ({
      ...a,
      submissions_count: countMap.get(a._id.toString()) || 0
    })) as any;
  }

  /**
   * Fetches single assessment by ID with answer key protection and grade isolation
   */
  async getAssessmentById(id: string, isSuperAdmin = false, studentId?: string): Promise<any> {
    const queryBuilder = AssessmentModel.findById(id);

    if (isSuperAdmin) {
      queryBuilder.select('+questions.correct_option_index +questions.accepted_answers +questions.model_answer_text +questions.youtube_solution_url +extraction_source');
    } else {
      queryBuilder.select('-questions.correct_option_index -questions.accepted_answers -questions.model_answer_text -questions.youtube_solution_url -extraction_source');
    }

    const assessment = await queryBuilder.lean();
    if (!assessment) {
      throw new AppError('Assessment not found', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    if (studentId && !isSuperAdmin && !assessment.is_placement_test) {
      const student = await UserModel.findById(studentId).select('grade_level curriculum');
      if (student && student.grade_level && assessment.grade_level && !isAcademicTrackCompatible(student.curriculum, student.grade_level, assessment.curriculum, assessment.grade_level)) {
        const hasActiveUnitSub = assessment.unit_package_id
          ? await SubscriptionModel.exists({
              student_id: new Types.ObjectId(studentId),
              unit_package_id: assessment.unit_package_id,
              subscription_status: 'ACTIVE'
            })
          : null;
        if (!hasActiveUnitSub) {
          throw new AppError('عذراً، هذا الاختبار مخصص لصف دراسي آخر فقط ولا يمكنك الوصول إليه.', 403, ERROR_CODES.FORBIDDEN_403);
        }
      }
    }

    return assessment as any;
  }

  /**
   * Retrieves full submission feedback for student or parent.
   * Resolves by submission._id OR latest submission for assessment_id.
   * If result is published, includes full question details, student answer, correct answer,
   * YouTube solution URLs, teacher notes, and custom mistake cases.
   */
  async getSubmissionFeedback(userId: string, userRole: string, id: string) {
    let submission: any = null;

    if (Types.ObjectId.isValid(id)) {
      submission = await SubmissionModel.findById(id)
        .populate('assessment_id')
        .populate('unit_package_id', 'title_ar title_en');
    }

    if (!submission && Types.ObjectId.isValid(id)) {
      // Fallback: check if id is assessmentId
      submission = await SubmissionModel.findOne({
        student_id: new Types.ObjectId(userId),
        assessment_id: new Types.ObjectId(id)
      })
        .sort({ attempt_number: -1, createdAt: -1 })
        .populate('assessment_id')
        .populate('unit_package_id', 'title_ar title_en');
    }

    if (!submission) {
      throw new AppError('Submission not found', 404, ERROR_CODES.NOT_FOUND_404);
    }

    // Role check: Student can only view their own; Parent can only view their child's; Super Admin can view all
    if (userRole === ROLES.STUDENT && submission.student_id.toString() !== userId) {
      throw new AppError('Unauthorized to view this submission', 403, ERROR_CODES.FORBIDDEN_403);
    }
    if (userRole === ROLES.PARENT) {
      const parentUser = await UserModel.findById(userId).lean();
      const studentUser = await UserModel.findById(submission.student_id).lean();
      const parentPhone = parentUser?.phone || (parentUser as any)?.phone_number;
      if (!parentUser || !studentUser || studentUser.parent_phone !== parentPhone) {
        throw new AppError('Unauthorized to view this child submission', 403, ERROR_CODES.FORBIDDEN_403);
      }
    }

    const assessment = submission.assessment_id;
    const unitPackage = submission.unit_package_id;

    // If the submission is still IN_PROGRESS, finalize it if expired; otherwise block student feedback view until submitted
    if (submission.sync_queue_status === 'IN_PROGRESS') {
      const expiredUpdate = resolveExpiredSubmissionUpdate(submission, assessment, new Date());
      if (expiredUpdate) {
        Object.assign(submission, expiredUpdate);
        try {
          if (typeof submission.save === 'function') {
            await submission.save();
          }
        } catch {
          // Non-fatal fallback
        }
      } else if (userRole !== ROLES.SUPER_ADMIN) {
        throw new AppError(
          'هذه المحاولة ما زالت قيد الحل. يرجى استكمال الاختبار وتسليمه أولاً.',
          400,
          ERROR_CODES.BAD_REQUEST_400
        );
      }
    }

    const totalPoints = assessment ? assessment.total_points : 0;
    const isPublished = submission.result_visibility === 'PUBLISHED_TO_STUDENT_AND_PARENT';
    const scorePercentage = (totalPoints > 0 && isPublished) ? Math.round((submission.final_total_score / totalPoints) * 100) : null;
    const hasEssayQuestions = !!assessment?.has_essay_questions || (submission.uploaded_solution_imgs && submission.uploaded_solution_imgs.length > 0);

    // 3-Day Review Window Policy for Essay Quizzes:
    // Students can review full essay questions & handwritten solution steps for 3 days only after grading/publishing.
    const REVIEW_WINDOW_MS = 3 * 24 * 60 * 60 * 1000; // 3 days
    let isReviewExpired = false;
    let reviewExpiresAt: Date | null = null;

    if (hasEssayQuestions && isPublished) {
      const referenceTime = submission.graded_at || submission.client_submitted_at || submission.createdAt;
      if (referenceTime) {
        reviewExpiresAt = new Date(new Date(referenceTime).getTime() + REVIEW_WINDOW_MS);
        if (Date.now() > reviewExpiresAt.getTime() && userRole === ROLES.STUDENT) {
          isReviewExpired = true;
        }
      }
    }

    // Fetch full assessment with correct options, accepted answers, and solution URLs
    const fullAssessment = await AssessmentModel.findById(assessment._id).select('+questions.correct_option_index +questions.accepted_answers +questions.model_answer_text +questions.youtube_solution_url').lean();
    const questions = fullAssessment?.questions || [];
    const questionMap = new Map(questions.map((q: any) => [q._id.toString(), q]));

    const mcqAnswersMap = new Map<string, any>(
      (submission.mcq_answers || []).map((ans: any) => [ans.question_id.toString(), ans])
    );
    const textAnswersMap = new Map<string, any>(
      (submission.text_answers || []).map((ans: any) => [ans.question_id.toString(), ans])
    );
    const essayAnswersMap = new Map<string, any>(
      (submission.essay_answers || []).map((ans: any) => [ans.question_id.toString(), ans])
    );

    const mistakeCases: IQuestionMistakeResponseDto[] = [];

    // 1. Check all MCQ and INPUT_TEXT questions for mistakes or unanswered (only once published to prevent answer-key leakage)
    if (isPublished) {
      questions.forEach((q: any, idx: number) => {
        if (q.question_type === 'MCQ') {
          const studentAns: any = mcqAnswersMap.get(q._id.toString());
          const isCorrect = studentAns ? studentAns.is_correct : false;

          if (!isCorrect) {
            const selectedIdx = studentAns ? studentAns.selected_option_index : null;
            const selectedText = selectedIdx !== null && selectedIdx !== undefined && q.options[selectedIdx]
              ? q.options[selectedIdx]
              : 'لم تتم الإجابة';
            const correctText = q.correct_option_index !== undefined && q.options[q.correct_option_index]
              ? q.options[q.correct_option_index]
              : '';

            mistakeCases.push({
              questionId: q._id.toString(),
              questionOrder: idx + 1,
              questionPromptText: q.question_text || `السؤال رقم ${idx + 1}`,
              questionImageUrl: q.question_image_url || null,
              studentTextAnswer: selectedText,
              correctAnswerText: correctText,
              errorNote: `إجابة غير صحيحة. الإجابة الصحيحة هي: "${correctText}"`,
              youtubeSolutionUrl: q.youtube_solution_url || null
            });
          }
        } else if (q.question_type === 'INPUT_TEXT') {
          const studentAns: any = textAnswersMap.get(q._id.toString());
          const isCorrect = studentAns ? studentAns.is_correct : false;

          if (!isCorrect) {
            const studentTyped = studentAns ? (studentAns.text_answer || 'لم تتم الإجابة') : 'لم تتم الإجابة';
            const acceptedText = q.accepted_answers && q.accepted_answers.length > 0
              ? q.accepted_answers.join(' / ')
              : '';

            mistakeCases.push({
              questionId: q._id.toString(),
              questionOrder: idx + 1,
              questionPromptText: q.question_text || `السؤال رقم ${idx + 1}`,
              questionImageUrl: q.question_image_url || null,
              studentTextAnswer: studentTyped,
              correctAnswerText: acceptedText,
              errorNote: `إجابة غير صحيحة. الإجابات المقبولة هي: "${acceptedText}"`,
              youtubeSolutionUrl: q.youtube_solution_url || null
            });
          }
        }
      });
    }

    // 2. Add teacher's custom mistake cases (for essay or specific questions)
    (submission.custom_mistake_cases || []).forEach((c: any, cIdx: number) => {
      const q = c.question_id ? questionMap.get(c.question_id.toString()) : null;
      mistakeCases.push({
        questionId: c.question_id ? c.question_id.toString() : undefined,
        questionOrder: q ? questions.findIndex((x: any) => x._id.toString() === c.question_id.toString()) + 1 : (c.question_order || questions.length + cIdx + 1),
        questionPromptText: q ? q.question_text : (c.question_prompt_text || 'ملاحظة تصحيح مسألة مقالية'),
        questionImageUrl: q ? (q.question_image_url || null) : null,
        studentTextAnswer: '',
        correctAnswerText: '',
        errorNote: c.error_note,
        youtubeSolutionUrl: c.youtube_solution_url || (q ? q.youtube_solution_url : null)
      });
    });

    // 3. Build full review of ALL questions (correct and incorrect) for student review
    const questionsReview: IQuestionReviewResponseDto[] = [];
    const totalEssayQuestions = questions.filter(
      (x: any) => x.question_type === 'ESSAY_PHOTO' || x.question_type === 'ESSAY'
    ).length;
    const hasAnyTaggedUploadedImg = (submission.uploaded_solution_imgs || []).some((img: any) =>
      Boolean(img.question_id)
    );

    questions.forEach((q: any, idx: number) => {
      const qIdStr = q._id.toString();
      const isMcq = q.question_type === 'MCQ';
      const isInputText = q.question_type === 'INPUT_TEXT';
      const isEssay = q.question_type === 'ESSAY_PHOTO' || q.question_type === 'ESSAY';

      const mcqAns: any = isMcq ? mcqAnswersMap.get(qIdStr) : null;
      const textAns: any = isInputText ? textAnswersMap.get(qIdStr) : null;
      let essayAns: any = isEssay ? essayAnswersMap.get(qIdStr) : null;
      if (!essayAns && isEssay && totalEssayQuestions === 1 && (submission.essay_answers || []).length === 1) {
        essayAns = submission.essay_answers[0];
      }

      let isCorrect: boolean | null | undefined = undefined;
      let pointsEarned: number | null | undefined = undefined;

      if (!isPublished) {
        isCorrect = null;
        pointsEarned = null;
      } else if (isMcq) {
        isCorrect = mcqAns ? !!mcqAns.is_correct : false;
        pointsEarned = isCorrect ? (Number(q.points) || 1) : 0;
      } else if (isInputText) {
        isCorrect = textAns ? !!textAns.is_correct : false;
        pointsEarned = isCorrect ? (Number(q.points) || 1) : 0;
      } else if (isEssay) {
        if (essayAns) {
          pointsEarned = Math.round((Number(essayAns.points_earned) || 0) * 100) / 100;
          isCorrect = pointsEarned > 0;
        } else if (submission.essay_manual_score !== undefined && submission.essay_manual_score !== null) {
          if (totalEssayQuestions === 1) {
            pointsEarned = Math.round((Number(submission.essay_manual_score) || 0) * 100) / 100;
            isCorrect = pointsEarned > 0;
          } else if (totalEssayQuestions > 1) {
            pointsEarned = Math.round((Number(submission.essay_manual_score) / totalEssayQuestions) * 100) / 100;
            isCorrect = pointsEarned > 0;
          }
        }
      }

      const selectedIdx = mcqAns ? mcqAns.selected_option_index : null;
      const selectedText = isMcq
        ? (selectedIdx !== null && selectedIdx !== undefined && q.options && q.options[selectedIdx]
          ? q.options[selectedIdx]
          : 'لم تتم الإجابة')
        : isInputText
        ? (textAns?.text_answer || (isPublished ? 'لم تتم الإجابة' : ''))
        : '';

      const correctText = isPublished
        ? (isMcq && q.correct_option_index !== undefined && q.options && q.options[q.correct_option_index]
          ? q.options[q.correct_option_index]
          : isInputText && q.accepted_answers?.length
          ? q.accepted_answers.join(' / ')
          : isInputText && q.model_answer_text
          ? q.model_answer_text
          : '')
        : '';

      const customNote = (submission.custom_mistake_cases || []).find(
        (c: any) => c.question_id && c.question_id.toString() === qIdStr
      );

      const questionSolutionImages: ISolutionImageResponseDto[] = (submission.uploaded_solution_imgs || [])
        .filter((img: any) => {
          if (img.question_id) {
            return img.question_id.toString() === qIdStr;
          }
          return !hasAnyTaggedUploadedImg && totalEssayQuestions === 1 && isEssay;
        })
        .map((img: any) => toSolutionImageResponseDto(img, qIdStr));

      questionsReview.push({
        questionId: qIdStr,
        questionOrder: idx + 1,
        questionType: q.question_type,
        questionText: q.question_text || `السؤال رقم ${idx + 1}`,
        questionImageUrl: q.question_image_url || null,
        options: q.options || [],
        selectedOptionIndex: selectedIdx,
        studentTextAnswer: selectedText,
        correctOptionIndex: isPublished ? q.correct_option_index : undefined,
        correctAnswerText: correctText,
        isCorrect,
        points: Number(q.points) || 1,
        pointsEarned,
        youtubeSolutionUrl: isPublished ? (q.youtube_solution_url || customNote?.youtube_solution_url || null) : null,
        teacherNote: customNote ? customNote.error_note : (essayAns?.teacher_note || null),
        acceptedAnswers: isPublished && isInputText ? (q.accepted_answers || []) : undefined,
        studentSolutionImages: questionSolutionImages
      });
    });

    const essaySolutionImages: ISolutionImageResponseDto[] = (submission.uploaded_solution_imgs || []).map((img: any) =>
      toSolutionImageResponseDto(img)
    );

    const completedAttemptsCount = assessment
      ? await SubmissionModel.countDocuments({
          student_id: submission.student_id,
          assessment_id: assessment._id,
          sync_queue_status: 'SYNCED_ONLINE'
        })
      : 1;
    const maxAttempts = assessment?.max_attempts || 1;
    const canRetake = assessment ? (completedAttemptsCount < maxAttempts) : false;

    return {
      submissionId: submission._id.toString(),
      assessmentId: assessment ? assessment._id.toString() : '',
      unitId: unitPackage ? unitPackage._id.toString() : (assessment?.unit_package_id ? assessment.unit_package_id.toString() : ''),
      maxAttempts,
      completedAttemptsCount,
      canRetake,
      assessmentTitleAr: assessment ? (assessment.title_ar || 'تقييم تدريبي') : 'تقييم تدريبي',
      assessmentTitleEn: resolveSafeEnglishTitle(assessment?.title_en, assessment?.title_ar, 'Assessment'),
      unitTitleAr: unitPackage ? (unitPackage.title_ar || 'الوحدة الدراسية') : 'الوحدة الدراسية',
      unitTitleEn: unitPackage ? resolveSafeEnglishTitle(unitPackage.title_en, unitPackage.title_ar, 'Course Unit') : 'Course Unit',
      resultVisibility: submission.result_visibility,
      mcqAutoScore: isPublished ? submission.mcq_auto_score : null,
      essayManualScore: isPublished ? submission.essay_manual_score : null,
      finalTotalScore: isPublished ? submission.final_total_score : null,
      maxScore: totalPoints,
      scorePercentage,
      gradedAt: submission.graded_at ? submission.graded_at.toISOString() : (submission.createdAt ? submission.createdAt.toISOString() : ''),
      teacherFeedbackNotes: submission.teacher_feedback_notes || '',
      hasEssayQuestions,
      isReviewExpired,
      reviewExpiresAt: reviewExpiresAt ? reviewExpiresAt.toISOString() : null,
      customMistakeCases: isReviewExpired ? [] : mistakeCases,
      questionsReview: isReviewExpired ? [] : questionsReview,
      essaySolutionImages: isReviewExpired ? [] : essaySolutionImages
    };
  }

  /**
   * Retrieves all completed / in-progress submissions for the authenticated student
   * GET /api/v1/assessments/my-submissions
   * Lazily auto-finalizes any expired IN_PROGRESS stubs so the student always sees truthful status.
   */
  async getMySubmissions(studentId: string) {
    const submissions = await SubmissionModel.find({
      student_id: new Types.ObjectId(studentId),
      sync_queue_status: { $in: ['SYNCED_ONLINE', 'IN_PROGRESS'] }
    })
      .populate('assessment_id')
      .populate('unit_package_id', 'title_ar title_en')
      .sort({ createdAt: -1 })
      .lean();

    const now = new Date();
    for (const sub of submissions as any[]) {
      const expiredUpdate = resolveExpiredSubmissionUpdate(sub, sub.assessment_id, now);
      if (expiredUpdate) {
        Object.assign(sub, expiredUpdate);
        try {
          if (mongoose.connection.readyState === 1 && typeof SubmissionModel.updateOne === 'function') {
            await SubmissionModel.updateOne({ _id: sub._id }, { $set: expiredUpdate });
          }
        } catch {
          // Non-fatal in unit tests or transient errors
        }
      }
    }

    return submissions.map((sub: any) => mapStudentSubmissionSummary(sub));
  }
}

