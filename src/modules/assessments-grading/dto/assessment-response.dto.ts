/**
 * Spider Math Educational Platform
 * Canonical Backend Assessment & Feedback Response DTOs + Pure Mappers
 * Enforces unified camelCase contracts across Student, Parent, and Admin portals
 * with defense-in-depth answer-key stripping.
 */

export interface ISolutionImageResponseDto {
  questionId?: string;
  imageUrl: string;
  rotationDeg: number;
  sizeKb?: number;
}

export interface ISanitizedStudentQuestionDto {
  id: string;
  order: number;
  type: 'MCQ' | 'ESSAY' | 'INPUT_TEXT';
  textAr: string;
  textEn: string;
  questionImageUrl: string | null;
  options: string[];
  points: number;
  moduleIndex: 1 | 2;
  requiresDesmos: boolean;
}

export interface IQuestionMistakeResponseDto {
  questionId?: string;
  questionOrder: number;
  questionPromptText: string;
  questionImageUrl?: string | null;
  studentTextAnswer: string;
  correctAnswerText: string;
  errorNote: string;
  youtubeSolutionUrl: string | null;
}

export interface IQuestionReviewResponseDto {
  questionId: string;
  questionOrder: number;
  questionType: string;
  questionText: string;
  questionImageUrl: string | null;
  options: string[];
  selectedOptionIndex: number | null;
  studentTextAnswer: string;
  correctOptionIndex?: number;
  correctAnswerText: string;
  isCorrect?: boolean | null;
  points: number;
  pointsEarned?: number | null;
  youtubeSolutionUrl: string | null;
  teacherNote: string | null;
  acceptedAnswers?: string[];
  studentSolutionImages: ISolutionImageResponseDto[];
}

export function toSolutionImageResponseDto(
  img: {
    question_id?: { toString(): string } | string | null;
    questionId?: string;
    image_url?: string;
    imageUrl?: string;
    rotation_deg?: number;
    rotationDeg?: number;
    size_kb?: number;
    sizeKb?: number;
  },
  fallbackQuestionId?: string
): ISolutionImageResponseDto {
  return {
    questionId: img.question_id
      ? img.question_id.toString()
      : (img.questionId ?? fallbackQuestionId),
    imageUrl: img.image_url ?? img.imageUrl ?? '',
    rotationDeg: Number(img.rotation_deg ?? img.rotationDeg ?? 0) || 0,
    sizeKb: img.size_kb ?? img.sizeKb
  };
}

/**
 * Pure mapper converting a Mongoose question document into a sanitized student DTO.
 * Strictly omits `correct_option_index`, `accepted_answers`, `model_answer_text`,
 * and `youtube_solution_url` as defense-in-depth against answer leakage.
 */
export function toSanitizedStudentQuestionDto(
  raw: Record<string, any>,
  index: number,
  requiresDesmos: boolean
): ISanitizedStudentQuestionDto {
  const id = raw._id ? raw._id.toString() : (raw.id ? String(raw.id) : `q_${index}`);
  const rawType = String(raw.question_type ?? raw.type ?? 'MCQ').toUpperCase();
  const hasOpts = Array.isArray(raw.options) && raw.options.length > 0;

  let type: 'MCQ' | 'ESSAY' | 'INPUT_TEXT';
  if (rawType === 'INPUT_TEXT' || rawType === 'SHORT_ANSWER') {
    type = 'INPUT_TEXT';
  } else if (rawType === 'ESSAY_PHOTO' || rawType === 'ESSAY' || !hasOpts) {
    type = 'ESSAY';
  } else {
    type = 'MCQ';
  }

  return {
    id,
    order: Number(raw.question_order ?? raw.order ?? index + 1) || index + 1,
    type,
    textAr: String(raw.question_text_ar ?? raw.question_text ?? raw.textAr ?? ''),
    textEn: String(raw.question_text_en ?? raw.textEn ?? ''),
    questionImageUrl: raw.question_image_url ?? raw.questionImageUrl ?? null,
    options: Array.isArray(raw.options) ? raw.options.map((opt: unknown) => String(opt ?? '')) : [],
    points: Number(raw.points) || 1,
    moduleIndex: (raw.module_index === 2 || raw.moduleIndex === 2) ? 2 : 1,
    requiresDesmos: Boolean(raw.requires_desmos ?? raw.requiresDesmos ?? requiresDesmos)
  };
}
