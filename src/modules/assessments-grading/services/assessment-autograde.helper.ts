import { Types } from 'mongoose';
import { AssessmentModel } from '../../../models/assessment.model';
import { IMcqAnswer, ITextAnswer } from '../../../models/submission.model';
import {
  assessmentAnswerKeyCache,
  IAssessmentAnswerKeyPayload
} from '../../../config/cache.config';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { QuestionGraderFactory } from '../factories/question-grader.factory';

export interface IExtendedAssessmentPayload extends IAssessmentAnswerKeyPayload {
  unitPackageId?: string | null;
  hasEssayQuestions: boolean;
  requiresTeacherReview?: boolean;
  timeLimitMinutes: number;
  titleAr: string;
  titleEn: string;
}

/**
 * Resolves and caches the assessment answer key payload used by auto-grading and draft saving.
 */
export async function getOrLoadAssessmentAnswerKeyPayload(
  assessmentId: string
): Promise<IExtendedAssessmentPayload> {
  let cachedPayload = assessmentAnswerKeyCache.get(assessmentId) as
    | IExtendedAssessmentPayload
    | undefined;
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
export function autoGradeAssessmentAnswers(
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

export function mapUploadedSolutionImages(
  imgs: Array<{ question_id?: string; image_url: string; size_kb?: number; rotation_deg?: number }> = []
) {
  return imgs
    .filter((img) => img && typeof img.image_url === 'string' && img.image_url.trim())
    .map((img) => ({
      question_id:
        img.question_id && Types.ObjectId.isValid(img.question_id)
          ? new Types.ObjectId(img.question_id)
          : undefined,
      image_url: img.image_url,
      size_kb: img.size_kb,
      rotation_deg: img.rotation_deg ?? 0
    }));
}

export function extractSavedAttemptAnswers(submission: any): {
  savedMcqAnswers: Record<string, number>;
  savedTextAnswers: Record<string, string>;
  savedSolutionImages: Array<{
    questionId?: string;
    imageUrl: string;
    rotationDeg?: number;
    sizeKb?: number;
  }>;
} {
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

  return { savedMcqAnswers, savedTextAnswers, savedSolutionImages };
}

export function assertSubmissionQuestionsAnswered(
  cachedPayload: IExtendedAssessmentPayload,
  dto: {
    mcq_answers?: Array<{ question_id: string }>;
    text_answers?: Array<{ question_id: string; text_answer: string }>;
    uploaded_solution_imgs?: Array<{ question_id?: string }>;
    is_auto_submit?: boolean;
    elapsed_time_sec: number;
  }
): void {
  const answeredIds = new Set([
    ...(dto.mcq_answers || []).map((a) => a.question_id.toString()),
    ...(dto.text_answers || [])
      .filter((a) => a.text_answer && a.text_answer.trim())
      .map((a) => a.question_id.toString()),
    ...(dto.uploaded_solution_imgs || []).map((img) => (img.question_id ? img.question_id.toString() : ''))
  ]);
  const missingQuestions = cachedPayload.questions.filter((q) => !answeredIds.has(q.questionId));
  if (
    missingQuestions.length > 0 &&
    !dto.is_auto_submit &&
    dto.elapsed_time_sec < cachedPayload.timeLimitMinutes * 60
  ) {
    throw new AppError(
      'لا يمكن تسليم الامتحان أو الواجب بوجود أسئلة غير مجاب عنها! يرجى حل كافة الأسئلة قبل التسليم.',
      400,
      ERROR_CODES.VALIDATION_ERROR_400
    );
  }
}
