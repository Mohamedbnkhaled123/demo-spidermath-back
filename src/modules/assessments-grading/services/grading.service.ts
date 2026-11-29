import { Types } from 'mongoose';
import { SubmissionModel, ISubmissionDocument, IEssayAnswer } from '../../../models/submission.model';
import { AssessmentModel, IAssessmentDocument } from '../../../models/assessment.model';
import { UserModel, IUserDocument } from '../../../models/user.model';
import { GamificationLogModel } from '../../../models/gamification-log.model';
import { NotificationFactory } from '../../../common/factories/notification.factory';
import { notificationDispatchService } from '../../gamification-alerts/services/notification-dispatch.service';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { ROLES } from '../../../common/constants/roles.constant';
import { GradeSubmissionDto } from '../dto/grade-submission.dto';
import { validateAndNormalizeYouTubeUrl } from '../utils/youtube-url.util';
import { HomeworkGradedXpStrategy, QuizPassedXpStrategy } from '../strategies/xp-calculation.strategy';
import { resolveExpiredSubmissionUpdate } from './assessments.service';
import { findMatchingParentUserIds } from '../../../common/utils/parent-lookup.util';
import {
  gradingQueryService,
  IAllSubmissionsQuery,
  IPendingSubmissionsQuery
} from './grading-query.service';

export type { IAllSubmissionsQuery, IPendingSubmissionsQuery };

export class GradingService {
  /**
   * Lists all submissions with comprehensive filtering (GET /api/v1/admin/submissions).
   */
  async getAllSubmissions(query: IAllSubmissionsQuery) {
    return gradingQueryService.getAllSubmissions(query);
  }

  /**
   * Lists submissions pending manual teacher review (GET /api/v1/admin/submissions/pending-review).
   */
  async getPendingSubmissions(query: IPendingSubmissionsQuery) {
    return gradingQueryService.getPendingSubmissions(query);
  }

  /**
   * Grades a student submission (POST /api/v1/admin/submissions/:id/grade).
   */
  async gradeSubmission(
    _adminId: string,
    submissionId: string,
    dto: GradeSubmissionDto
  ): Promise<ISubmissionDocument> {
    const prepared = await this.loadAndPrepareSubmissionForGrading(submissionId);
    const { submission, assessment, student } = prepared;
    const wasAlreadyPublished = submission.result_visibility === 'PUBLISHED_TO_STUDENT_AND_PARENT';

    // Sanitize custom mistake cases: strictly text note + unprotected YouTube solution URL
    const sanitizedMistakes = dto.custom_mistake_cases.map((c) => ({
      question_id:
        c.question_id && Types.ObjectId.isValid(c.question_id)
          ? new Types.ObjectId(c.question_id)
          : undefined,
      error_note: (c.error_note || '').trim(),
      youtube_solution_url: validateAndNormalizeYouTubeUrl(c.youtube_solution_url)
    }));

    const { totalAutoScore, essayScore, finalTotalScore } = this.computeAutoAndEssayScores(
      submission,
      assessment!,
      dto
    );

    const hasEssayAnswers = Boolean(dto.essay_answers && dto.essay_answers.length > 0);
    submission.mcq_auto_score = totalAutoScore;
    submission.essay_manual_score = essayScore;
    if (!(dto.preserve_final_score && submission.is_final_score_overridden)) {
      submission.final_total_score = finalTotalScore;
      if (hasEssayAnswers) {
        submission.is_final_score_overridden = false;
      }
    }
    submission.teacher_feedback_notes = dto.teacher_feedback_notes;
    submission.custom_mistake_cases = sanitizedMistakes;

    this.applyLegacySubmissionGuards(submission, false);

    // Never auto-publish while grading essay questions — the teacher must explicitly approve/publish.
    const shouldPublish =
      dto.publish !== undefined ? dto.publish : !hasEssayAnswers;
    const isTransitioningToPublished = shouldPublish && !wasAlreadyPublished;

    if (isTransitioningToPublished) {
      submission.result_visibility = 'PUBLISHED_TO_STUDENT_AND_PARENT';
      submission.graded_at = new Date();
    }

    await submission.save({ validateModifiedOnly: true });

    if (isTransitioningToPublished) {
      const firstSolutionUrl =
        sanitizedMistakes.find((m) => m.youtube_solution_url)?.youtube_solution_url ?? null;

      await this.awardGradingXpAndNotify({
        mode: 'HOMEWORK',
        submission,
        assessment: assessment!,
        student: student!,
        finalTotalScore: submission.final_total_score,
        youtubeSolutionUrl: firstSolutionUrl,
        swallowNotificationErrors: false
      });
    }

    return submission;
  }

  /**
   * Approves and publishes any pending submission with a single click.
   */
  async approveSubmission(_adminId: string, submissionId: string): Promise<ISubmissionDocument> {
    const prepared = await this.loadAndPrepareSubmissionForGrading(submissionId, {
      skipIfAlreadyPublished: true
    });
    if (prepared.alreadyPublished) {
      return prepared.submission;
    }

    const { submission, assessment, student } = prepared;
    const { totalAutoScore, essayScore, finalTotalScore } = this.computeAutoAndEssayScores(
      submission,
      assessment!
    );

    this.applyLegacySubmissionGuards(submission, true);

    submission.mcq_auto_score = totalAutoScore;
    submission.essay_manual_score = essayScore;
    submission.final_total_score = finalTotalScore;
    submission.result_visibility = 'PUBLISHED_TO_STUDENT_AND_PARENT';
    submission.graded_at = new Date();
    await submission.save({ validateModifiedOnly: true });

    const firstSolutionUrl =
      (submission.custom_mistake_cases || []).find((m) => m.youtube_solution_url)
        ?.youtube_solution_url ?? null;

    await this.awardGradingXpAndNotify({
      mode: 'APPROVAL',
      submission,
      assessment: assessment!,
      student: student!,
      finalTotalScore,
      youtubeSolutionUrl: firstSolutionUrl,
      swallowNotificationErrors: true
    });

    return submission;
  }

  /**
   * Updates the final total score of an ALREADY PUBLISHED submission without sending duplicate notifications.
   * PATCH /api/v1/admin/submissions/:id/final-score
   */
  async updatePublishedFinalScore(
    _adminId: string,
    submissionId: string,
    finalScore: number
  ): Promise<ISubmissionDocument> {
    const prepared = await this.loadAndPrepareSubmissionForGrading(submissionId);
    const { submission, assessment } = prepared;

    if (submission.result_visibility !== 'PUBLISHED_TO_STUDENT_AND_PARENT') {
      throw new AppError(
        'لا يمكن تعديل الدرجة النهائية قبل اعتماد ونشر النتيجة.',
        400,
        ERROR_CODES.BAD_REQUEST_400
      );
    }

    const questionsSum = (assessment!.questions || []).reduce(
      (sum, q: any) => sum + (Number(q.points) || 0),
      0
    );
    const maxScore =
      Number(assessment!.total_points) > 0 ? Number(assessment!.total_points) : questionsSum;

    if (!Number.isFinite(finalScore) || finalScore < 0 || (maxScore > 0 && finalScore > maxScore)) {
      throw new AppError(
        `الدرجة النهائية يجب أن تكون بين 0 و ${maxScore}.`,
        400,
        ERROR_CODES.BAD_REQUEST_400
      );
    }

    const normalizedScore = Math.round(finalScore * 100) / 100;
    this.applyLegacySubmissionGuards(submission, false);

    submission.final_total_score = normalizedScore;
    submission.is_final_score_overridden = true;
    await submission.save({ validateModifiedOnly: true });

    return submission;
  }

  /**
   * Bulk or single teacher action on submissions (HIDE_FROM_TEACHER or PERMANENT_DELETE).
   */
  async bulkDeleteOrHideSubmissions(
    submissionIds: string[],
    mode: 'HIDE_FROM_TEACHER' | 'PERMANENT_DELETE'
  ) {
    const validIds = this.parseValidSubmissionIds(submissionIds);
    const objectIds = validIds.map((id) => new Types.ObjectId(id));

    if (mode === 'HIDE_FROM_TEACHER') {
      const updateRes = await SubmissionModel.updateMany(
        { _id: { $in: objectIds } },
        {
          $set: {
            hidden_from_teacher: true,
            hidden_from_teacher_at: new Date()
          }
        }
      );

      return {
        mode,
        affectedCount: updateRes.modifiedCount ?? updateRes.matchedCount ?? validIds.length,
        submissionIds: validIds
      };
    }

    const deleteRes = await SubmissionModel.deleteMany({ _id: { $in: objectIds } });
    return {
      mode,
      affectedCount: deleteRes.deletedCount ?? validIds.length,
      submissionIds: validIds
    };
  }

  /**
   * Restores previously hidden submissions back to teacher dashboard visibility.
   */
  async restoreHiddenSubmissions(submissionIds: string[]) {
    const validIds = this.parseValidSubmissionIds(submissionIds);
    const objectIds = validIds.map((id) => new Types.ObjectId(id));
    const updateRes = await SubmissionModel.updateMany(
      { _id: { $in: objectIds } },
      {
        $set: {
          hidden_from_teacher: false,
          hidden_from_teacher_at: null
        }
      }
    );

    return {
      restoredCount: updateRes.modifiedCount ?? updateRes.matchedCount ?? validIds.length,
      submissionIds: validIds
    };
  }

  private parseValidSubmissionIds(submissionIds: string[]): string[] {
    const validIds = Array.from(
      new Set((submissionIds || []).map((id) => id.trim()).filter((id) => Types.ObjectId.isValid(id)))
    );
    if (validIds.length === 0) {
      throw new AppError('No valid submission IDs provided', 400, ERROR_CODES.BAD_REQUEST_400);
    }
    return validIds;
  }

  private async loadAndPrepareSubmissionForGrading(
    submissionId: string,
    options?: { skipIfAlreadyPublished?: boolean }
  ): Promise<{
    submission: ISubmissionDocument;
    assessment?: IAssessmentDocument;
    student?: IUserDocument;
    alreadyPublished?: boolean;
  }> {
    const cleanId = String(submissionId || '').trim();
    if (!cleanId || !Types.ObjectId.isValid(cleanId)) {
      throw new AppError('Invalid submission ID format', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const submission = await SubmissionModel.findById(cleanId);
    if (!submission) {
      throw new AppError('Submission not found', 404, ERROR_CODES.NOT_FOUND_404);
    }

    if (
      options?.skipIfAlreadyPublished &&
      submission.result_visibility === 'PUBLISHED_TO_STUDENT_AND_PARENT'
    ) {
      return { submission, alreadyPublished: true };
    }

    const assessment = await AssessmentModel.findById(submission.assessment_id);
    if (!assessment) {
      throw new AppError('Associated assessment not found', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    if (submission.sync_queue_status === 'IN_PROGRESS') {
      const expiredUpdate = resolveExpiredSubmissionUpdate(submission, assessment, new Date());
      if (expiredUpdate) {
        submission.sync_queue_status = expiredUpdate.sync_queue_status;
        submission.server_received_at = expiredUpdate.server_received_at;
        submission.client_submitted_at = expiredUpdate.client_submitted_at;
        submission.elapsed_time_sec = expiredUpdate.elapsed_time_sec;
      } else {
        throw new AppError(
          'لا يمكن تصحيح محاولة ما زالت قيد الحل ولم يسلّمها الطالب بعد.',
          400,
          ERROR_CODES.BAD_REQUEST_400
        );
      }
    }

    const student = await UserModel.findById(submission.student_id);
    if (!student) {
      throw new AppError('Student account not found', 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    }

    return { submission, assessment, student };
  }

  private computeAutoAndEssayScores(
    submission: ISubmissionDocument,
    assessment: IAssessmentDocument,
    dto?: GradeSubmissionDto
  ): { totalAutoScore: number; essayScore: number; finalTotalScore: number } {
    const sumPoints = (arr?: any[]) => (arr || []).reduce((sum, item) => sum + (Number(item.points_earned) || 0), 0);
    const hasAutoAnswers =
      Boolean(submission.mcq_answers?.length) || Boolean(submission.text_answers?.length);
    const totalAutoScore = hasAutoAnswers
      ? sumPoints(submission.mcq_answers) + sumPoints(submission.text_answers)
      : Number(submission.mcq_auto_score) || 0;

    let essayScore: number;

    if (dto) {
      essayScore = Math.round((Number(dto.essay_manual_score) || 0) * 100) / 100;
      if (dto.essay_answers && dto.essay_answers.length > 0) {
        const existingMap = new Map<string, IEssayAnswer>();
        for (const ea of submission.essay_answers || []) {
          if (ea.question_id) {
            existingMap.set(ea.question_id.toString(), {
              question_id: ea.question_id,
              points_earned: Number(ea.points_earned) || 0,
              decision: ea.decision || null,
              teacher_note: ea.teacher_note || ''
            });
          }
        }
        for (const eq of dto.essay_answers) {
          const validQId = Types.ObjectId.isValid(eq.question_id)
            ? new Types.ObjectId(eq.question_id)
            : ((assessment.questions?.[0]?._id as Types.ObjectId) || new Types.ObjectId());
          existingMap.set(validQId.toString(), {
            question_id: validQId,
            points_earned: Number(eq.points_earned) || 0,
            decision: eq.decision || null,
            teacher_note: eq.teacher_note || ''
          });
        }
        submission.essay_answers = Array.from(existingMap.values());
        essayScore = Math.round(sumPoints(submission.essay_answers) * 100) / 100;
      } else if (
        submission.essay_answers &&
        submission.essay_answers.length > 0 &&
        (dto.essay_manual_score === undefined || dto.essay_manual_score === null)
      ) {
        essayScore = Math.round(sumPoints(submission.essay_answers) * 100) / 100;
      }
    } else {
      const hasEssayAnswers = Array.isArray(submission.essay_answers) && submission.essay_answers.length > 0;
      essayScore = hasEssayAnswers
        ? Math.round(sumPoints(submission.essay_answers) * 100) / 100
        : Math.round((Number(submission.essay_manual_score) || 0) * 100) / 100;
    }

    const finalTotalScore = Math.round((totalAutoScore + essayScore) * 100) / 100;
    return { totalAutoScore, essayScore, finalTotalScore };
  }

  private applyLegacySubmissionGuards(
    submission: ISubmissionDocument,
    sanitizeMistakeQuestionIds: boolean
  ): void {
    if (!submission.server_started_at) {
      submission.server_started_at = (submission as any).createdAt || new Date();
    }
    if (!submission.client_started_at) {
      submission.client_started_at = submission.server_started_at;
    }
    if (Array.isArray(submission.uploaded_solution_imgs)) {
      submission.uploaded_solution_imgs.forEach((img: any) => {
        if (img.question_id && !Types.ObjectId.isValid(img.question_id)) {
          img.question_id = undefined;
        }
      });
    }
    if (sanitizeMistakeQuestionIds && Array.isArray(submission.custom_mistake_cases)) {
      submission.custom_mistake_cases.forEach((m: any) => {
        if (m.question_id && !Types.ObjectId.isValid(m.question_id)) {
          m.question_id = undefined;
        }
      });
    }
  }

  private async awardGradingXpAndNotify(params: {
    mode: 'HOMEWORK' | 'APPROVAL';
    submission: ISubmissionDocument;
    assessment: IAssessmentDocument;
    student: IUserDocument;
    finalTotalScore: number;
    youtubeSolutionUrl: string | null;
    swallowNotificationErrors: boolean;
  }): Promise<void> {
    const {
      mode,
      submission,
      assessment,
      student,
      finalTotalScore,
      youtubeSolutionUrl,
      swallowNotificationErrors
    } = params;

    try {
      const existingXpLog = await GamificationLogModel.findOne({
        student_id: student._id,
        reference_id: submission._id
      });

      if (!existingXpLog) {
        const scorePercentage =
          assessment.total_points > 0 ? (finalTotalScore / assessment.total_points) * 100 : 0;

        const xpToAward =
          mode === 'HOMEWORK'
            ? new HomeworkGradedXpStrategy().calculateDelta({
                baseXpReward: Number(assessment.xp_reward) || 30,
                scorePercentage
              })
            : new QuizPassedXpStrategy().calculateDelta({
                baseXpReward: Number(assessment.xp_reward) || 30,
                scorePercentage,
                isSuspiciousFastSolve: !!submission.is_suspicious_fast_solve,
                clockTamperDetected: !!submission.clock_tamper_detected
              });

        if (xpToAward > 0 && !isNaN(xpToAward)) {
          await UserModel.findByIdAndUpdate(student._id, {
            $inc: { total_xp: xpToAward }
          });

          const fallbackLabel = mode === 'HOMEWORK' ? 'الواجب' : 'التقييم';
          const titleSnippet = (assessment.title_ar || assessment.title_en || fallbackLabel).slice(
            0,
            100
          );
          await GamificationLogModel.create({
            student_id: student._id,
            xp_delta: xpToAward,
            action_type: mode === 'HOMEWORK' ? 'HOMEWORK_SUBMITTED' : 'QUIZ_PASSED',
            reference_id: submission._id,
            reason_note:
              mode === 'HOMEWORK'
                ? `Graded homework "${titleSnippet}"`
                : `Approved assessment "${titleSnippet}"`
          });
        }
      }
    } catch (xpErr) {
      console.warn(
        mode === 'HOMEWORK'
          ? 'Failed to record gamification XP on homework grade:'
          : 'Failed to record gamification XP on approval:',
        xpErr
      );
    }

    const dispatchNotifications = async () => {
      const titleAr = mode === 'APPROVAL' ? assessment.title_ar || 'التقييم الدراسي' : assessment.title_ar;
      const titleEn = mode === 'APPROVAL' ? assessment.title_en || 'Academic Assessment' : assessment.title_en;
      const totalPoints = mode === 'APPROVAL' ? assessment.total_points || 1 : assessment.total_points;

      const studentAlert = NotificationFactory.createHomeworkGradedAlert({
        recipientId: student._id as Types.ObjectId,
        recipientRole: ROLES.STUDENT,
        assessmentTitleAr: titleAr,
        assessmentTitleEn: titleEn,
        score: finalTotalScore,
        totalPoints,
        youtubeSolutionUrl,
        submissionId: submission._id
      });
      await notificationDispatchService.dispatchOne(studentAlert);

      const matchedParentIds = await findMatchingParentUserIds(student as any);
      await Promise.allSettled(
        matchedParentIds.map((parentId) =>
          notificationDispatchService.dispatchOne(
            NotificationFactory.createHomeworkGradedAlert({
              recipientId: parentId,
              recipientRole: ROLES.PARENT,
              assessmentTitleAr: titleAr,
              assessmentTitleEn: titleEn,
              score: finalTotalScore,
              totalPoints,
              youtubeSolutionUrl,
              submissionId: submission._id
            })
          )
        )
      );
    };

    if (swallowNotificationErrors) {
      try {
        await dispatchNotifications();
      } catch (notifErr) {
        console.warn('Failed to dispatch notifications on approval:', notifErr);
      }
    } else {
      await dispatchNotifications();
    }
  }
}
