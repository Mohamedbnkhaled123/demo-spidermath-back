import mongoose, { Types } from 'mongoose';
import {
  AssessmentModel,
  IAssessmentDocument,
  IExtractionSource,
  IQuestionItem
} from '../../../models/assessment.model';
import { SubmissionModel, IMcqAnswer, ITextAnswer } from '../../../models/submission.model';
import {
  cloneExtractionSource,
  scheduleRemovedExtractionAssetCleanup
} from './assessment-submission.helpers';
import { UnitPackageModel } from '../../../models/unit-package.model';
import { UserModel } from '../../../models/user.model';
import { GamificationLogModel } from '../../../models/gamification-log.model';
import { NotificationFactory } from '../../../common/factories/notification.factory';
import {
  notificationDispatchService,
  resolveContentNotificationRecipients
} from '../../gamification-alerts/services/notification-dispatch.service';
import { assessmentAnswerKeyCache, publicCmsCache } from '../../../config/cache.config';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { CreateAssessmentDto } from '../dto/assessment-create.dto';
import { UpdateAssessmentDto } from '../dto/assessment-update.dto';
import { QuestionGraderFactory } from '../factories/question-grader.factory';
import { validateAndNormalizeYouTubeUrl } from '../utils/youtube-url.util';

export class AssessmentAdminCrudService {
  /**
   * Creates a new assessment in Admin Studio and dispatches student alerts if published.
   */
  public async createAssessment(
    _adminId: string,
    dto: CreateAssessmentDto
  ): Promise<IAssessmentDocument> {
    const totalPoints = dto.questions.reduce((sum, q) => sum + (q.points || 1), 0);
    const hasEssayQuestions = dto.questions.some((q) => q.question_type === 'ESSAY_PHOTO');

    const sanitizedQuestions = dto.questions.map((q) => ({
      ...q,
      youtube_solution_url: validateAndNormalizeYouTubeUrl(q.youtube_solution_url)
    }));

    const assessment = await AssessmentModel.create({
      unit_package_id:
        dto.unit_package_id && Types.ObjectId.isValid(dto.unit_package_id)
          ? new Types.ObjectId(dto.unit_package_id)
          : null,
      lecture_id:
        dto.lecture_id && Types.ObjectId.isValid(dto.lecture_id)
          ? new Types.ObjectId(dto.lecture_id)
          : null,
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
      requires_teacher_review:
        dto.requires_teacher_review ?? (hasEssayQuestions || dto.assessment_type === 'HOMEWORK'),
      total_points: totalPoints,
      xp_reward: dto.xp_reward,
      is_published:
        dto.is_published !== undefined ? dto.is_published : sanitizedQuestions.length > 0,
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

    if (
      assessment.is_published &&
      !assessment.is_placement_test &&
      mongoose.connection.readyState === 1
    ) {
      try {
        const recipientIds = await resolveContentNotificationRecipients({
          unitPackageId: assessment.unit_package_id,
          isFree: assessment.is_free,
          curriculum: assessment.curriculum,
          gradeLevel: assessment.grade_level
        });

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
   * Lightweight teacher-only sync for assessment extraction source metadata (PDF/images on Cloudinary).
   */
  public async updateExtractionSource(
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

    const previousSource = cloneExtractionSource(existing.extraction_source);
    existing.extraction_source = extractionSource;
    await existing.save();

    scheduleRemovedExtractionAssetCleanup(previousSource, extractionSource);

    return {
      id: existing._id.toString(),
      extraction_source: cloneExtractionSource(existing.extraction_source)
    };
  }

  /**
   * Safe Mid-Exam Editing & Automatic Regrading Pass (PATCH /api/v1/admin/assessments/:id).
   */
  public async updateAssessment(
    _adminId: string,
    assessmentId: string,
    dto: UpdateAssessmentDto,
    retryAttempt = 0
  ): Promise<IAssessmentDocument> {
    const assessment = await AssessmentModel.findById(assessmentId).select(
      '+questions.correct_option_index +questions.accepted_answers +extraction_source'
    );
    if (!assessment) {
      throw new AppError('Assessment not found', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    const previousExtractionSource = cloneExtractionSource(assessment.extraction_source);
    const submissionsCount = await SubmissionModel.countDocuments({ assessment_id: assessment._id });

    if (dto.questions !== undefined && dto.questions.length === 0) {
      throw new AppError(
        'لا يمكن حفظ الكويز بدون إضافة سؤال واحد على الأقل!',
        400,
        ERROR_CODES.VALIDATION_ERROR_400
      );
    }

    if (dto.is_published === true) {
      const qCount =
        dto.questions !== undefined ? dto.questions.length : assessment.questions?.length || 0;
      if (qCount === 0) {
        throw new AppError(
          'لا يمكن تفعيل ونشر كويز فارغ! يرجى إضافة سؤال واحد على الأقل قبل النشر.',
          400,
          ERROR_CODES.VALIDATION_ERROR_400
        );
      }
    }

    const allowStructuralMeta = submissionsCount === 0;
    let answerKeyChanged = false;

    if (dto.questions) {
      if (!allowStructuralMeta) {
        answerKeyChanged = this.detectAnswerKeyChange(assessment.questions, dto.questions);
      }
      this.applySanitizedQuestions(assessment, dto.questions);
    }

    this.applyAssessmentMetadataUpdates(assessment, dto, allowStructuralMeta);

    const saveOutcome = await this.saveWithVersionRetry(assessment, retryAttempt, () =>
      this.updateAssessment(_adminId, assessmentId, dto, retryAttempt + 1)
    );
    if (saveOutcome.retried) {
      return saveOutcome.document;
    }

    assessmentAnswerKeyCache.delete(assessmentId);
    publicCmsCache.clear();
    if (dto.extraction_source !== undefined) {
      scheduleRemovedExtractionAssetCleanup(previousExtractionSource, dto.extraction_source);
    }

    if (!allowStructuralMeta && answerKeyChanged) {
      await this.regradeExistingSubmissions(assessment);
    }

    return assessment;
  }

  /**
   * Deletes an assessment, cleans up orphan submissions, and decrements parent unit quizzes_count.
   */
  public async deleteAssessment(assessmentId: string): Promise<void> {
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

    scheduleRemovedExtractionAssetCleanup(assessment.extraction_source, null);
    assessmentAnswerKeyCache.delete(assessmentId);
    publicCmsCache.clear();
  }

  /**
   * Toggles the is_free status of an assessment (excluding HOMEWORK).
   */
  public async toggleAssessmentFree(assessmentId: string): Promise<IAssessmentDocument> {
    if (!Types.ObjectId.isValid(assessmentId)) {
      throw new AppError('Invalid assessment ID', 400, ERROR_CODES.BAD_REQUEST_400);
    }
    const assessment = await AssessmentModel.findById(assessmentId);
    if (!assessment) {
      throw new AppError('Assessment not found', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    if (assessment.assessment_type === 'HOMEWORK') {
      throw new AppError(
        'لا يمكن جعل الواجب المنزلي محتوى مجانياً، الواجبات خاصة دائماً بالمشتركين',
        400,
        ERROR_CODES.BAD_REQUEST_400
      );
    }

    assessment.is_free = !assessment.is_free;
    await assessment.save();

    assessmentAnswerKeyCache.delete(assessmentId);
    publicCmsCache.clear();
    return assessment;
  }

  private detectAnswerKeyChange(
    currentQuestions: IQuestionItem[],
    incomingQuestions: NonNullable<UpdateAssessmentDto['questions']>
  ): boolean {
    const currentById = new Map<string, IQuestionItem>();
    for (const cq of currentQuestions) {
      if (cq._id) {
        currentById.set(cq._id.toString(), cq);
      }
    }

    for (let i = 0; i < incomingQuestions.length; i++) {
      const incomingQ = incomingQuestions[i];
      if (!incomingQ) continue;
      const incomingId = ((incomingQ as any)._id || (incomingQ as any).id)?.toString();
      const currentQ = (incomingId ? currentById.get(incomingId) : undefined) || currentQuestions[i];
      if (!currentQ) continue;

      if (
        incomingQ.question_type === 'MCQ' &&
        incomingQ.correct_option_index !== undefined &&
        incomingQ.correct_option_index !== currentQ.correct_option_index
      ) {
        return true;
      }

      if (
        incomingQ.question_type === 'INPUT_TEXT' &&
        incomingQ.accepted_answers !== undefined &&
        JSON.stringify(incomingQ.accepted_answers) !== JSON.stringify(currentQ.accepted_answers)
      ) {
        return true;
      }
    }
    return false;
  }

  private applySanitizedQuestions(
    assessment: IAssessmentDocument,
    questions: NonNullable<UpdateAssessmentDto['questions']>
  ): void {
    const sanitizedQuestions = questions.map((q) => {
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
    assessment.has_essay_questions = sanitizedQuestions.some(
      (q) => q.question_type === 'ESSAY_PHOTO'
    );
  }

  private toOptionalObjectId(val: string | null | undefined): Types.ObjectId | null {
    return val && Types.ObjectId.isValid(val) ? new Types.ObjectId(val) : null;
  }

  private applyAssessmentMetadataUpdates(
    assessment: IAssessmentDocument,
    dto: UpdateAssessmentDto,
    includeUnrestrictedFields: boolean
  ): void {
    const rawDto = dto as Record<string, any>;
    const rawAss = assessment as Record<string, any>;

    if (includeUnrestrictedFields) {
      for (const key of ['curriculum', 'grade_level', 'academic_term', 'assessment_type', 'min_expected_solve_sec', 'is_placement_test']) {
        if (rawDto[key] !== undefined) rawAss[key] = rawDto[key];
      }
      if (rawDto.is_free !== undefined) {
        assessment.is_free = assessment.assessment_type === 'HOMEWORK' ? false : !!rawDto.is_free;
      }
    }

    for (const key of [
      'title_ar', 'title_en', 'time_limit_minutes', 'is_multi_module',
      'module_1_time_minutes', 'module_2_time_minutes', 'pass_percentage',
      'max_attempts', 'graph_calculator', 'reference_sheet_url',
      'extraction_source', 'xp_reward'
    ]) {
      if (rawDto[key] !== undefined) rawAss[key] = rawDto[key];
    }

    if (dto.available_from !== undefined) assessment.available_from = dto.available_from ? new Date(dto.available_from) : null;
    if (dto.available_until !== undefined) assessment.available_until = dto.available_until ? new Date(dto.available_until) : null;
    if (dto.is_published !== undefined) {
      assessment.is_published = dto.is_published;
    } else if (dto.questions && dto.questions.length > 0) {
      assessment.is_published = true;
    }
    if (dto.unit_package_id !== undefined) assessment.unit_package_id = this.toOptionalObjectId(dto.unit_package_id);
    if (dto.lecture_id !== undefined) assessment.lecture_id = this.toOptionalObjectId(dto.lecture_id);
  }

  private async saveWithVersionRetry(
    assessment: IAssessmentDocument,
    retryAttempt: number,
    retryFn: () => Promise<IAssessmentDocument>
  ): Promise<{ document: IAssessmentDocument; retried: boolean }> {
    const MAX_VERSION_RETRIES = 3;
    try {
      await assessment.save();
      return { document: assessment, retried: false };
    } catch (saveErr: any) {
      if (saveErr && saveErr.name === 'VersionError' && retryAttempt < MAX_VERSION_RETRIES) {
        const retriedDoc = await retryFn();
        return { document: retriedDoc, retried: true };
      }
      throw saveErr;
    }
  }

  /**
   * Executes fair automatic re-grading pass across all existing submissions.
   */
  private async regradeExistingSubmissions(assessment: IAssessmentDocument): Promise<void> {
    const submissions = await SubmissionModel.find({ assessment_id: assessment._id });
    if (submissions.length === 0) return;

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
      const shouldSyncComputedTotal =
        !sub.is_final_score_overridden &&
        sub.final_total_score !== totalAutoScore + sub.essay_manual_score;

      if (answersModified || sub.mcq_auto_score !== totalAutoScore || shouldSyncComputedTotal) {
        const oldScore = sub.final_total_score;
        const newTotalScore = sub.is_final_score_overridden
          ? sub.final_total_score
          : totalAutoScore + sub.essay_manual_score;
        const scoreDelta = newTotalScore - oldScore;

        sub.mcq_answers = updatedMcqAnswers;
        sub.text_answers = updatedTextAnswers;
        sub.mcq_auto_score = totalAutoScore;
        if (!sub.is_final_score_overridden) {
          sub.final_total_score = newTotalScore;
        }
        await sub.save();

        if (sub.result_visibility === 'PUBLISHED_TO_STUDENT_AND_PARENT' && scoreDelta !== 0) {
          const xpAdjustment = Math.round(
            (scoreDelta / assessment.total_points) * assessment.xp_reward
          );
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
}

export const assessmentAdminCrudService = new AssessmentAdminCrudService();
