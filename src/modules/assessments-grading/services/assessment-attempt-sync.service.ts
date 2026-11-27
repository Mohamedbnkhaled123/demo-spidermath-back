import crypto from 'crypto';
import { Types } from 'mongoose';
import { AssessmentModel, IAssessmentDocument } from '../../../models/assessment.model';
import { SubmissionModel } from '../../../models/submission.model';
import { SubscriptionModel } from '../../../models/subscription.model';
import { UserModel } from '../../../models/user.model';
import { GamificationLogModel } from '../../../models/gamification-log.model';
import { NotificationFactory } from '../../../common/factories/notification.factory';
import { notificationDispatchService } from '../../gamification-alerts/services/notification-dispatch.service';
import { LruCacheStore } from '../../../config/cache.config';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { ROLES, UserRole } from '../../../common/constants/roles.constant';
import { assertStudentTrackCompatibleOrSubscribed } from '../../../common/utils/academic-access.util';
import { getSuperAdminId } from '../../../common/utils/admin-lookup.util';
import { findMatchingParentUserIds } from '../../../common/utils/parent-lookup.util';
import { SubmissionSyncDto } from '../dto/submission-sync.dto';
import { toSanitizedStudentQuestionDto } from '../dto/assessment-response.dto';
import { MonotonicTimingAuditStrategy } from '../strategies/monotonic-timing-audit.strategy';
import { QuizPassedXpStrategy } from '../strategies/xp-calculation.strategy';
import {
  IStartAssessmentResponse,
  ISyncSubmissionResponse,
  STUDENT_START_ASSESSMENT_PROJECTION,
  resolveExpiredSubmissionUpdate
} from './assessment-submission.helpers';
import {
  IExtendedAssessmentPayload,
  assertSubmissionQuestionsAnswered,
  autoGradeAssessmentAnswers,
  extractSavedAttemptAnswers,
  getOrLoadAssessmentAnswerKeyPayload,
  mapUploadedSolutionImages
} from './assessment-autograde.helper';

const processedSubmissionNotificationCache = new LruCacheStore<{ notified: boolean }>({
  max: 10000,
  ttl: 24 * 60 * 60 * 1000
});

export class AssessmentAttemptSyncService {
  /**
   * Starts an assessment attempt, creates/resumes an IN_PROGRESS submission, and returns the sanitized bundle.
   */
  public async startAndCacheAssessment(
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
    if (!assessment.is_published && userRole !== ROLES.SUPER_ADMIN) {
      throw new AppError('This assessment is not currently available', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    if (!assessment.is_placement_test && userRole === ROLES.STUDENT) {
      const student = await UserModel.findById(studentId).select('grade_level curriculum');
      await assertStudentTrackCompatibleOrSubscribed({
        student,
        studentId,
        targetCurriculum: assessment.curriculum,
        targetGradeLevel: assessment.grade_level,
        unitPackageId: assessment.unit_package_id,
        allowActiveSubscriptionBypass: true,
        errorMessage: 'عذراً، هذا الاختبار مخصص لصف دراسي آخر فقط ولا يمكنك الوصول إليه.'
      });
    }

    const now = new Date();
    if (assessment.available_from && now < assessment.available_from) {
      throw new AppError('This assessment is not open yet', 403, ERROR_CODES.ASSESSMENT_NOT_STARTED_YET);
    }
    if (assessment.available_until && now > assessment.available_until) {
      throw new AppError('This assessment deadline has passed', 403, ERROR_CODES.ASSESSMENT_EXPIRED);
    }

    await this.assertSubscriptionAccess(assessment, studentId, userRole);

    let submission = await SubmissionModel.findOne({
      assessment_id: assessment._id,
      student_id: new Types.ObjectId(studentId),
      sync_queue_status: 'IN_PROGRESS'
    });

    if (submission) {
      const expiredUpdate = resolveExpiredSubmissionUpdate(submission, assessment, now);
      if (expiredUpdate) {
        Object.assign(submission, expiredUpdate, { graded_at: expiredUpdate.graded_at ?? undefined });
        await submission.save();
        submission = null;
      }
    }

    const serverStartedAt = new Date();
    const isResumed = Boolean(submission);

    if (!submission) {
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
        })
          .sort({ attempt_number: -1, createdAt: -1 })
          .lean();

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

      const lastAttempt = await SubmissionModel.findOne({
        assessment_id: assessment._id,
        student_id: new Types.ObjectId(studentId)
      })
        .sort({ attempt_number: -1 })
        .lean();

      submission = await SubmissionModel.create({
        idempotency_key: crypto.randomUUID(),
        assessment_id: assessment._id,
        student_id: new Types.ObjectId(studentId),
        unit_package_id: assessment.unit_package_id ?? null,
        attempt_number: lastAttempt ? lastAttempt.attempt_number + 1 : 1,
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

    const sanitizedAssessment = await AssessmentModel.findById(assessmentId)
      .select(STUDENT_START_ASSESSMENT_PROJECTION)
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

    const { savedMcqAnswers, savedTextAnswers, savedSolutionImages } =
      extractSavedAttemptAnswers(submission);

    return {
      assessment: normalizedAssessment as unknown as Partial<IAssessmentDocument>,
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
   * Saves in-progress draft answers on the active IN_PROGRESS stub.
   */
  public async saveDraftAnswers(
    studentId: string,
    assessmentId: string,
    payload: {
      idempotency_key?: string;
      mcq_answers?: Array<{ question_id: string; selected_option_index: number }>;
      text_answers?: Array<{ question_id: string; text_answer: string }>;
      uploaded_solution_imgs?: Array<{
        question_id?: string;
        image_url: string;
        size_kb?: number;
        rotation_deg?: number;
      }>;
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
    if (payload.idempotency_key) query.idempotency_key = payload.idempotency_key;

    const activeStub = await SubmissionModel.findOne(query);
    if (!activeStub) return { saved: false };

    const cachedPayload = await getOrLoadAssessmentAnswerKeyPayload(assessmentId);
    const validMcq = (payload.mcq_answers || []).filter(
      (a) => a && a.question_id && Types.ObjectId.isValid(a.question_id)
    );
    const validText = (payload.text_answers || []).filter(
      (a) => a && a.question_id && Types.ObjectId.isValid(a.question_id)
    );

    const { gradedMcqAnswers, gradedTextAnswers, totalAutoScore } = autoGradeAssessmentAnswers(
      cachedPayload,
      validMcq,
      validText
    );
    const safeImgs = mapUploadedSolutionImages(payload.uploaded_solution_imgs);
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
   */
  public async syncSubmission(
    studentId: string,
    assessmentId: string,
    dto: SubmissionSyncDto
  ): Promise<ISyncSubmissionResponse> {
    const cachedPayload = await getOrLoadAssessmentAnswerKeyPayload(assessmentId);
    const serverReceivedAt = new Date();
    const serverStartedAt = new Date(dto.client_started_at);

    assertSubmissionQuestionsAnswered(cachedPayload, dto);

    const auditResult = new MonotonicTimingAuditStrategy().audit({
      elapsedTimeSec: dto.elapsed_time_sec,
      minExpectedSolveSec: cachedPayload.minExpectedSolveSec,
      serverStartedAt,
      serverReceivedAt,
      isOfflineSynced: dto.is_offline_cached
    });

    const { gradedMcqAnswers, gradedTextAnswers, totalAutoScore } = autoGradeAssessmentAnswers(
      cachedPayload,
      dto.mcq_answers || [],
      dto.text_answers || []
    );

    const hasEssay =
      cachedPayload.hasEssayQuestions ||
      cachedPayload.questions.some((q) => q.questionType === 'ESSAY_PHOTO');
    const requiresReview = hasEssay || !!cachedPayload.requiresTeacherReview;
    const resultVisibility: 'HIDDEN_PENDING_TEACHER' | 'PUBLISHED_TO_STUDENT_AND_PARENT' =
      requiresReview ? 'HIDDEN_PENDING_TEACHER' : 'PUBLISHED_TO_STUDENT_AND_PARENT';

    let xpAwarded = 0;
    if (resultVisibility === 'PUBLISHED_TO_STUDENT_AND_PARENT') {
      const scorePercentage =
        cachedPayload.totalPoints > 0 ? (totalAutoScore / cachedPayload.totalPoints) * 100 : 0;
      xpAwarded = new QuizPassedXpStrategy().calculateDelta({
        baseXpReward: cachedPayload.xpReward || 30,
        scorePercentage,
        isSuspiciousFastSolve: auditResult.isSuspiciousFastSolve,
        clockTamperDetected: auditResult.clockTamperDetected
      });
      if (xpAwarded > 0) {
        await UserModel.findByIdAndUpdate(studentId, { $inc: { total_xp: xpAwarded } });
        await GamificationLogModel.create({
          student_id: new Types.ObjectId(studentId),
          xp_delta: xpAwarded,
          action_type: 'QUIZ_PASSED',
          reason_note: `Auto-published assessment "${cachedPayload.titleAr}"`
        });
      }
    }

    const shouldDispatchNotifications = !processedSubmissionNotificationCache.has(dto.idempotency_key);
    const finalTotalScore = totalAutoScore;
    const mappedSolutionImgs = mapUploadedSolutionImages(dto.uploaded_solution_imgs);
    const syncedUpdateFields = {
      sync_queue_status: 'SYNCED_ONLINE' as const,
      reconnect_sync_at: dto.is_offline_cached ? new Date() : null,
      offline_disconnect_count: dto.offline_disconnect_count,
      client_submitted_at: new Date(dto.client_submitted_at),
      server_received_at: serverReceivedAt,
      elapsed_time_sec: dto.elapsed_time_sec,
      is_suspicious_fast_solve: auditResult.isSuspiciousFastSolve,
      clock_tamper_detected: auditResult.clockTamperDetected,
      mcq_answers: gradedMcqAnswers,
      text_answers: gradedTextAnswers,
      uploaded_solution_imgs: mappedSolutionImgs,
      result_visibility: resultVisibility,
      graded_at: resultVisibility === 'PUBLISHED_TO_STUDENT_AND_PARENT' ? new Date() : null,
      mcq_auto_score: totalAutoScore,
      essay_manual_score: 0,
      final_total_score: finalTotalScore
    };

    const insertBaseFields = {
      student_id: new Types.ObjectId(studentId),
      assessment_id: new Types.ObjectId(assessmentId),
      idempotency_key: dto.idempotency_key,
      unit_package_id:
        cachedPayload.unitPackageId && Types.ObjectId.isValid(cachedPayload.unitPackageId)
          ? new Types.ObjectId(cachedPayload.unitPackageId)
          : null,
      server_started_at: serverStartedAt,
      client_started_at: new Date(dto.client_started_at),
      is_offline_cached: dto.is_offline_cached,
      custom_mistake_cases: []
    };

    let submission: any;
    try {
      submission = await SubmissionModel.findOneAndUpdate(
        {
          student_id: insertBaseFields.student_id,
          assessment_id: insertBaseFields.assessment_id,
          idempotency_key: dto.idempotency_key
        },
        {
          $setOnInsert: { ...insertBaseFields, attempt_number: (dto as any).attempt_number || 1 },
          $set: syncedUpdateFields
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      ).lean();
    } catch (err: any) {
      if (err.code !== 11000) throw err;
      const existing = await SubmissionModel.findOne({
        student_id: insertBaseFields.student_id,
        idempotency_key: dto.idempotency_key
      }).lean();
      if (existing) {
        submission = existing;
      } else {
        const lastAttempt = await SubmissionModel.findOne({
          student_id: insertBaseFields.student_id,
          assessment_id: insertBaseFields.assessment_id
        })
          .sort({ attempt_number: -1 })
          .lean();
        submission = await SubmissionModel.create({
          ...insertBaseFields,
          ...syncedUpdateFields,
          attempt_number: (lastAttempt?.attempt_number ?? 0) + 1
        });
      }
    }

    if (shouldDispatchNotifications) {
      processedSubmissionNotificationCache.set(dto.idempotency_key, { notified: true });
      await this.dispatchSubmissionNotifications(studentId, assessmentId, cachedPayload);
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

  private async assertSubscriptionAccess(
    assessment: IAssessmentDocument,
    studentId: string,
    userRole: UserRole
  ): Promise<void> {
    if (assessment.is_placement_test || assessment.is_free || userRole === ROLES.SUPER_ADMIN) return;

    const studentObjId = new Types.ObjectId(studentId);
    if (assessment.unit_package_id) {
      const sub = await SubscriptionModel.findOne({
        student_id: studentObjId,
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
      return;
    }

    const student = await UserModel.findById(studentId).select('has_active_subscription');
    const hasActiveSub =
      student?.has_active_subscription ||
      (await SubscriptionModel.exists({ student_id: studentObjId, subscription_status: 'ACTIVE' }));
    if (!hasActiveSub) {
      throw new AppError(
        'عذراً، هذا الاختبار متاح فقط للطلاب أصحاب الاشتراكات النشطة بالمنصة.',
        403,
        ERROR_CODES.NO_ACTIVE_SUBSCRIPTION_403
      );
    }
  }

  private async dispatchSubmissionNotifications(
    studentId: string,
    assessmentId: string,
    cachedPayload: IExtendedAssessmentPayload
  ): Promise<void> {
    try {
      const [studentUser, superAdminId] = await Promise.all([
        UserModel.findById(studentId).select('full_name student_code parent_phone').lean(),
        getSuperAdminId()
      ]);
      const sName = studentUser?.full_name || 'طالب';
      const tasks: Promise<unknown>[] = [];

      if (superAdminId) {
        tasks.push(notificationDispatchService.dispatchOne(NotificationFactory.createAdminSubmissionReceivedAlert({
          adminId: superAdminId,
          studentName: sName,
          studentCode: studentUser?.student_code,
          assessmentId,
          assessmentTitleAr: cachedPayload.titleAr,
          assessmentTitleEn: cachedPayload.titleEn
        })));
      }

      if (studentUser) {
        const matchedParentIds = await findMatchingParentUserIds(studentUser as any);
        for (const parentId of matchedParentIds) {
          tasks.push(notificationDispatchService.dispatchOne(NotificationFactory.createParentSubmissionReceivedAlert({
            recipientId: parentId,
            studentName: sName,
            assessmentTitleAr: cachedPayload.titleAr,
            assessmentTitleEn: cachedPayload.titleEn
          })));
        }
      }

      await Promise.allSettled(tasks);
    } catch (alertErr) {
      console.warn('Failed to dispatch instant submission alert:', alertErr);
    }
  }
}

export const assessmentAttemptSyncService = new AssessmentAttemptSyncService();
