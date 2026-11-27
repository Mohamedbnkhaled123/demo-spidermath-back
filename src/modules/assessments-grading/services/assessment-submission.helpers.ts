import { IAssessmentDocument, IExtractionSource } from '../../../models/assessment.model';
import { IQuestionMistakeResponseDto } from '../dto/assessment-response.dto';
import { CloudinarySignedUploadAdapter } from '../adapters/cloudinary-signed-upload.adapter';

export const STUDENT_SAFE_ASSESSMENT_PROJECTION =
  '-questions.correct_option_index -questions.accepted_answers -questions.model_answer_text -questions.youtube_solution_url -extraction_source';

export const STUDENT_START_ASSESSMENT_PROJECTION =
  '-questions.correct_option_index -questions.accepted_answers -questions.model_answer_text -questions.youtube_solution_url';

export const ADMIN_FULL_ASSESSMENT_PROJECTION =
  '+questions.correct_option_index +questions.accepted_answers +questions.model_answer_text +questions.youtube_solution_url +extraction_source';

export const FEEDBACK_ANSWER_KEY_PROJECTION =
  '+questions.correct_option_index +questions.accepted_answers +questions.model_answer_text +questions.youtube_solution_url';

export const PARENT_REPORT_ASSESSMENT_PROJECTION =
  '+questions.correct_option_index +questions.youtube_solution_url';

export interface IStartAssessmentResponse {
  assessment: Partial<IAssessmentDocument>;
  submissionId: string;
  idempotencyKey: string;
  attemptNumber: number;
  serverStartedAt: Date;
  isResumed: boolean;
  savedMcqAnswers: Record<string, number>;
  savedTextAnswers: Record<string, string>;
  savedSolutionImages: Array<{
    questionId?: string;
    imageUrl: string;
    rotationDeg?: number;
    sizeKb?: number;
  }>;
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
    result_visibility: requiresReview
      ? 'HIDDEN_PENDING_TEACHER'
      : 'PUBLISHED_TO_STUDENT_AND_PARENT',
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
  const percentage =
    totalPoints > 0 && isPublished
      ? Math.round(((sub.final_total_score ?? 0) / totalPoints) * 100)
      : null;

  let gradeLabelAr = isInProgress
    ? 'قيد الحل الآن'
    : isPending
      ? 'في انتظار التصحيح اليدوي'
      : 'قيد التصحيح';
  let gradeLabelEn = isInProgress
    ? 'In Progress'
    : isPending
      ? 'Pending Manual Review'
      : 'Grading in Progress';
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

  const rawDate = sub.graded_at
    ? new Date(sub.graded_at)
    : sub.createdAt
      ? new Date(sub.createdAt)
      : null;
  const formattedDateAr = rawDate ? rawDate.toLocaleDateString('ar-EG', { dateStyle: 'medium' }) : '';
  const formattedDateEn = rawDate ? rawDate.toLocaleDateString('en-US', { dateStyle: 'medium' }) : '';

  const titleAr = assessment ? assessment.title_ar || 'تقييم دراسي' : 'تقييم دراسي';
  const titleEn = resolveSafeEnglishTitle(
    assessment?.title_en,
    assessment?.title_ar,
    'Academic Assessment'
  );
  const unitTitleAr = unit
    ? unit.title_ar || 'الوحدة الدراسية'
    : assessment?.title_ar || 'الوحدة الدراسية';
  const unitTitleEn = unit
    ? resolveSafeEnglishTitle(unit.title_en, unit.title_ar, titleEn)
    : resolveSafeEnglishTitle(assessment?.title_en, assessment?.title_ar, 'Course Unit');

  const gradedByAr = isInProgress
    ? 'لم يُسلّم بعد'
    : isPending
      ? 'في انتظار التصحيح اليدوي'
      : 'م/ هبة عبدالوهاب';
  const gradedByEn = isInProgress
    ? 'Not submitted yet'
    : isPending
      ? 'Pending Manual Review'
      : 'Eng. Heba Abdelwahab';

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
    status: isInProgress
      ? 'IN_PROGRESS'
      : isPending
        ? 'PENDING_REVIEW'
        : isPublished
          ? 'PUBLISHED'
          : sub.result_visibility,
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

/**
 * Shared builder for mistake cases across student submission feedback and parent full reports.
 */
export function buildSubmissionMistakeCases(params: {
  questions: any[];
  submission: any;
  isPublished: boolean;
  mode: 'feedback' | 'parent_report';
  mcqAnswersMap?: Map<string, any>;
  textAnswersMap?: Map<string, any>;
  questionMap?: Map<string, any>;
}): IQuestionMistakeResponseDto[] {
  const { questions, submission, isPublished, mode } = params;
  const questionMap =
    params.questionMap ??
    new Map(
      questions
        .filter((q: any) => q && q._id)
        .map((q: any) => [q._id.toString(), q])
    );
  const mcqAnswersMap =
    params.mcqAnswersMap ??
    new Map<string, any>(
      (submission.mcq_answers || [])
        .filter((ans: any) => ans && ans.question_id)
        .map((ans: any) => [ans.question_id.toString(), ans])
    );
  const textAnswersMap =
    params.textAnswersMap ??
    new Map<string, any>(
      (submission.text_answers || [])
        .filter((ans: any) => ans && ans.question_id)
        .map((ans: any) => [ans.question_id.toString(), ans])
    );

  const mistakeCases: IQuestionMistakeResponseDto[] = [];

  if (isPublished) {
    questions.forEach((q: any, idx: number) => {
      if (!q || !q._id) return;
      const qIdStr = q._id.toString();
      if (q.question_type === 'MCQ') {
        const studentAns: any = mcqAnswersMap.get(qIdStr);
        const isCorrect = studentAns ? studentAns.is_correct : false;

        if (!isCorrect) {
          const selectedIdx = studentAns ? studentAns.selected_option_index : null;
          const selectedText =
            selectedIdx !== null && selectedIdx !== undefined && q.options?.[selectedIdx]
              ? q.options[selectedIdx]
              : 'لم تتم الإجابة';
          const correctText =
            q.correct_option_index !== undefined && q.options?.[q.correct_option_index]
              ? q.options[q.correct_option_index]
              : '';

          const entry: any = {
            questionId: qIdStr,
            questionOrder: idx + 1,
            questionPromptText: q.question_text || `السؤال رقم ${idx + 1}`,
            studentTextAnswer: selectedText,
            correctAnswerText: correctText,
            errorNote:
              mode === 'parent_report'
                ? `إجابة الطالب: "${selectedText}" — الإجابة الصحيحة: "${correctText}"`
                : `إجابة غير صحيحة. الإجابة الصحيحة هي: "${correctText}"`,
            youtubeSolutionUrl: q.youtube_solution_url || null
          };
          if (mode === 'feedback') {
            entry.questionImageUrl = q.question_image_url || null;
          }
          mistakeCases.push(entry);
        }
      } else if (mode === 'feedback' && q.question_type === 'INPUT_TEXT') {
        const studentAns: any = textAnswersMap.get(qIdStr);
        const isCorrect = studentAns ? studentAns.is_correct : false;

        if (!isCorrect) {
          const studentTyped = studentAns
            ? studentAns.text_answer || 'لم تتم الإجابة'
            : 'لم تتم الإجابة';
          const acceptedText =
            q.accepted_answers && q.accepted_answers.length > 0
              ? q.accepted_answers.join(' / ')
              : '';

          mistakeCases.push({
            questionId: qIdStr,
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

  // In parent_report mode, custom mistakes are only included once published
  if (mode === 'feedback' || isPublished) {
    (submission.custom_mistake_cases || []).forEach((c: any, cIdx: number) => {
      const q = c.question_id ? questionMap.get(c.question_id.toString()) : null;
      const entry: any = {
        questionId: c.question_id
          ? c.question_id.toString()
          : mode === 'parent_report'
            ? null
            : undefined,
        questionOrder: q
          ? questions.findIndex((x: any) => x._id.toString() === c.question_id.toString()) + 1
          : c.question_order || questions.length + cIdx + 1,
        questionPromptText: q
          ? q.question_text
          : mode === 'parent_report'
            ? 'ملاحظة تصحيح المعلمة'
            : c.question_prompt_text || 'ملاحظة تصحيح مسألة مقالية',
        studentTextAnswer: '',
        correctAnswerText: '',
        errorNote: c.error_note,
        youtubeSolutionUrl: c.youtube_solution_url || (q ? q.youtube_solution_url : null)
      };
      if (mode === 'feedback') {
        entry.questionImageUrl = q ? q.question_image_url || null : null;
      }
      mistakeCases.push(entry);
    });
  }

  return mistakeCases;
}

export function cloneExtractionSource(source: IExtractionSource | null | undefined): IExtractionSource | null {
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

export function collectExtractionPublicIds(source: IExtractionSource | null | undefined): string[] {
  const plain = cloneExtractionSource(source);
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

export function scheduleRemovedExtractionAssetCleanup(
  previous: IExtractionSource | null | undefined,
  next: IExtractionSource | null | undefined
): void {
  const prevPlain = cloneExtractionSource(previous);
  const prevIds = collectExtractionPublicIds(prevPlain);
  if (prevIds.length === 0) return;
  const nextIds = new Set(collectExtractionPublicIds(next));
  const removedIds = prevIds.filter((id) => !nextIds.has(id));
  if (removedIds.length === 0) return;
  const resourceType: 'raw' | 'image' =
    prevPlain?.resource_type === 'image' || prevPlain?.file_type === 'image' ? 'image' : 'raw';
  void CloudinarySignedUploadAdapter.deleteExtractionAssets(removedIds, resourceType);
}
