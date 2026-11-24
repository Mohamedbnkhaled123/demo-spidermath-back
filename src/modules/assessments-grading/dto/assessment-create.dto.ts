import { z } from 'zod';
import {
  CURRICULUMS,
  ACADEMIC_TERMS
} from '../../../common/constants/curriculum-hierarchy.constant';
import {
  ASSESSMENT_TYPES,
  QUESTION_TYPES,
  GRAPH_CALCULATORS
} from '../../../models/assessment.model';

export const questionItemDtoSchema = z
  .object({
    _id: z.string().optional(),
    id: z.string().optional(),
    order: z.coerce.number().optional(),
    question_type: z.enum(QUESTION_TYPES).or(z.string()).optional(),
    type: z.string().optional(),
    question_text: z.string().trim().optional(),
    textAr: z.string().trim().optional(),
    text: z.string().trim().optional(),
    question_image_url: z.string().trim().nullable().optional(),
    questionImageUrl: z.string().trim().nullable().optional(),
    question_image_size_kb: z.number().nullable().optional(),
    options: z.array(z.string().trim()).optional().default([]),
    correct_option_index: z.union([z.coerce.number().int(), z.null()]).optional(),
    correctOptionIndex: z.union([z.coerce.number().int(), z.null()]).optional(),
    accepted_answers: z.array(z.string().trim()).optional(),
    acceptedAnswers: z.array(z.string().trim()).optional(),
    points: z.coerce.number().positive().default(1),
    module_index: z.coerce.number().int().min(1).max(2).optional(),
    moduleIndex: z.coerce.number().int().min(1).max(2).optional(),
    model_answer_text: z.string().trim().optional(),
    explanationAr: z.string().trim().optional(),
    youtube_solution_url: z.string().trim().nullable().optional(),
    youtubeSolutionUrl: z.string().trim().nullable().optional()
  })
  .passthrough()
  .superRefine((data, ctx) => {
    const qType = (data.question_type || data.type || 'MCQ').toUpperCase();
    const qText = (data.question_text || data.textAr || data.text || '').trim();
    const qImg = data.question_image_url || data.questionImageUrl;

    if (!qText && !qImg) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'يجب كتابة نص السؤال أو رفع صورة السؤال للمسألة الرياضية',
        path: ['question_text']
      });
    }

    if (qType === 'MCQ') {
      const options = (data.options || []).map((o) => (o || '').trim());
      if (options.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'يجب أن يحتوي سؤال الاختيار من متعدد على خيارين على الأقل',
          path: ['options']
        });
      }

      // Check for empty options
      if (options.some((opt) => !opt)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'لا يمكن ترك أحد خيارات الإجابة فارغاً، يرجى كتابة نص الإجابة لكل خيار',
          path: ['options']
        });
      }

      // Check for duplicate options (CRITICAL REQUIREMENT)
      const uniqueOptions = new Set(options);
      if (uniqueOptions.size < options.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'تنبيه: لا يمكن تكرار نفس الإجابة في أكثر من خيار! يجب أن تكون جميع الاختيارات مختلفة تماماً',
          path: ['options']
        });
      }

      const correctIdx = data.correct_option_index ?? data.correctOptionIndex;
      if (correctIdx === undefined || correctIdx === null || correctIdx < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'يجب تحديد الإجابة الصحيحة للسؤال',
          path: ['correct_option_index']
        });
      } else if (options.length > 0 && correctIdx >= options.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'خيار الإجابة الصحيحة المحدد خارج نطاق الخيارات المتاحة',
          path: ['correct_option_index']
        });
      }
    }

    if (qType === 'INPUT_TEXT' || qType === 'SHORT_ANSWER') {
      const rawAnswers = data.accepted_answers || data.acceptedAnswers || [];
      const validAnswers = rawAnswers.map((a: string) => (a || '').trim()).filter(Boolean);
      if (validAnswers.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'يجب إضافة إجابة صحيحة واحدة على الأقل للسؤال النصي (الإجابات المحتملة المقبولة)',
          path: ['accepted_answers']
        });
      }
    }
  })
  .transform((data) => {
    const rawType = (data.question_type || data.type || 'MCQ').toUpperCase();
    const isEssay = rawType === 'ESSAY' || rawType === 'ESSAY_PHOTO';
    const isInputText = rawType === 'INPUT_TEXT' || rawType === 'SHORT_ANSWER';
    const qType = isEssay ? 'ESSAY_PHOTO' : isInputText ? 'INPUT_TEXT' : 'MCQ';
    const qText = (data.question_text || data.textAr || data.text || '').trim();
    const qImg = data.question_image_url || data.questionImageUrl || null;
    const rawCorrectIdx = data.correct_option_index ?? data.correctOptionIndex;
    const correctIdx = qType === 'MCQ' ? Math.max(0, Number(rawCorrectIdx ?? 0)) : undefined;
    const options = qType === 'MCQ' ? (data.options || []).map((o) => (o || '').trim()) : [];
    const modelAns = (data.model_answer_text || data.explanationAr || '').trim();
    const acceptedAnswers = isInputText
      ? (data.accepted_answers || data.acceptedAnswers || []).map((a: string) => (a || '').trim()).filter(Boolean)
      : undefined;
    const rawModuleIdx = data.module_index ?? data.moduleIndex ?? 1;
    const moduleIndex: 1 | 2 = Number(rawModuleIdx) === 2 ? 2 : 1;

    const rawId = data._id || data.id;
    const validId = rawId && /^[0-9a-fA-F]{24}$/.test(rawId) ? rawId : undefined;

    return {
      _id: validId,
      order: data.order,
      question_type: qType,
      question_text: qText,
      question_image_url: qImg,
      question_image_size_kb: data.question_image_size_kb || null,
      options,
      ...(correctIdx !== undefined ? { correct_option_index: correctIdx } : {}),
      ...(acceptedAnswers !== undefined ? { accepted_answers: acceptedAnswers } : {}),
      points: data.points || 1,
      module_index: moduleIndex,
      model_answer_text: modelAns,
      youtube_solution_url: data.youtube_solution_url || data.youtubeSolutionUrl || null
    };
  });

export const createAssessmentBaseSchema = z.object({
  unit_package_id: z.string().optional().nullable(),
  unitPackageId: z.string().optional().nullable(),
  lecture_id: z.string().optional().nullable(),
  lectureId: z.string().optional().nullable(),
  is_placement_test: z.boolean().default(false),
  isPlacementTest: z.boolean().optional(),
  is_free: z.boolean().optional(),
  isFree: z.boolean().optional(),

  curriculum: z.enum(CURRICULUMS),
  grade_level: z.string({ required_error: 'grade_level is required' }).min(1, 'grade_level is required'),
  gradeLevel: z.string().optional(),
  academic_term: z.enum(ACADEMIC_TERMS).or(z.string()).default('TERM_1'),
  term: z.string().optional(),

  title_ar: z.string().trim().optional(),
  titleAr: z.string().optional(),
  title_en: z.string().trim().optional(),
  titleEn: z.string().optional(),
  title: z.string().trim().optional(),
  assessment_type: z.enum(ASSESSMENT_TYPES).default('QUIZ'),
  assessmentType: z.string().optional(),
  time_limit_minutes: z.coerce.number().int().positive().default(30),
  duration_minutes: z.coerce.number().int().positive().optional(),
  durationMinutes: z.coerce.number().int().positive().optional(),
  is_multi_module: z.boolean().optional().default(false),
  isMultiModule: z.boolean().optional(),
  module_1_time_minutes: z.coerce.number().int().positive().optional().nullable(),
  module1TimeMinutes: z.coerce.number().int().positive().optional().nullable(),
  module_2_time_minutes: z.coerce.number().int().positive().optional().nullable(),
  module2TimeMinutes: z.coerce.number().int().positive().optional().nullable(),
  pass_percentage: z.coerce.number().min(0).max(100).default(60),
  passPercentage: z.coerce.number().min(0).max(100).optional(),
  min_expected_solve_sec: z.coerce.number().int().min(5).default(30),
  max_attempts: z.coerce.number().int().positive().default(1),
  maxAttempts: z.coerce.number().int().positive().optional(),

  available_from: z.string().nullable().optional(),
  availableFrom: z.string().nullable().optional(),
  available_until: z.string().nullable().optional(),
  availableUntil: z.string().nullable().optional(),

  // Strictly limited to NONE or DESMOS (GeoGebra completely excluded)
  graph_calculator: z.enum(GRAPH_CALCULATORS).or(z.string()).default('NONE'),
  calculator_mode: z.string().optional(),
  calculatorType: z.string().optional(),
  reference_sheet_url: z.string().nullable().optional(),
  referenceSheetUrl: z.string().nullable().optional(),
  requires_teacher_review: z.boolean().optional(),
  requiresTeacherReview: z.boolean().optional(),
  requires_review: z.boolean().optional(),
  requiresReview: z.boolean().optional(),
  xp_reward: z.coerce.number().int().min(0).default(50),
  is_published: z.boolean().default(true),
  isPublished: z.boolean().optional(),

  questions: z.array(questionItemDtoSchema).default([])
}).passthrough();

export const createAssessmentDtoSchema = createAssessmentBaseSchema
  .superRefine((data, ctx) => {
    const rawTitle = (data.title_ar || data.titleAr || data.title_en || data.titleEn || (data as any).title || '').trim();
    if (!rawTitle) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Assessment title is required (Arabic or English)',
        path: ['title_ar']
      });
    }
  })
  .transform((data) => {
  const curriculum = data.curriculum as any;
  const gradeLevel = (data.grade_level || data.gradeLevel) as any;
  const academicTerm = (data.academic_term || data.term || 'TERM_1') as any;
  const rawTitle = (data.title_ar || data.titleAr || data.title_en || data.titleEn || (data as any).title || '').trim();
  const titleAr = (data.title_ar || data.titleAr || rawTitle).trim();
  const titleEn = (data.title_en || data.titleEn || rawTitle).trim();
  const assessmentType = (data.assessment_type || data.assessmentType || 'QUIZ') as any;
  const isMultiModule = data.is_multi_module ?? data.isMultiModule ?? false;
  const module1Time = data.module_1_time_minutes ?? data.module1TimeMinutes ?? null;
  const module2Time = data.module_2_time_minutes ?? data.module2TimeMinutes ?? null;
  const timeLimit = isMultiModule && (module1Time || module2Time)
    ? (Number(module1Time || 0) + Number(module2Time || 0))
    : (data.time_limit_minutes || data.duration_minutes || data.durationMinutes || 30);
  const passPercentage = data.pass_percentage ?? data.passPercentage ?? 60;
  const maxAttempts = data.max_attempts ?? data.maxAttempts ?? 1;
  const availableFrom = data.available_from ?? data.availableFrom ?? null;
  const availableUntil = data.available_until ?? data.availableUntil ?? null;
  const calc = (data.graph_calculator === 'DESMOS' || data.calculator_mode === 'DESMOS' || data.calculatorType === 'DESMOS') ? 'DESMOS' : 'NONE';
  const referenceSheetUrl = data.reference_sheet_url ?? data.referenceSheetUrl ?? null;
  const isPlacement = data.is_placement_test ?? data.isPlacementTest ?? false;
  const isFree = assessmentType === 'HOMEWORK' ? false : (data.is_free ?? data.isFree ?? false);
  const isPublished = data.is_published ?? data.isPublished ?? true;
  const unitId = data.unit_package_id || data.unitPackageId || null;
  const lectureId = data.lecture_id || data.lectureId || null;

  const questions = data.questions || [];
  const totalPoints = questions.reduce((sum, q) => sum + (q.points || 1), 0);
  const hasEssayQuestions = questions.some((q) => q.question_type === 'ESSAY_PHOTO');
  const rawRequiresReview = (data as any).requires_teacher_review ?? (data as any).requiresTeacherReview ?? (data as any).requires_review ?? (data as any).requiresReview ?? false;
  const requiresTeacherReview = (hasEssayQuestions || assessmentType === 'HOMEWORK') ? true : !!rawRequiresReview;

  return {
    ...data,
    curriculum,
    grade_level: gradeLevel,
    academic_term: academicTerm,
    title_ar: titleAr,
    title_en: titleEn,
    assessment_type: assessmentType,
    time_limit_minutes: timeLimit,
    is_multi_module: isMultiModule,
    module_1_time_minutes: module1Time,
    module_2_time_minutes: module2Time,
    pass_percentage: passPercentage,
    max_attempts: maxAttempts,
    available_from: availableFrom,
    available_until: availableUntil,
    graph_calculator: calc,
    reference_sheet_url: referenceSheetUrl,
    has_essay_questions: hasEssayQuestions,
    requires_teacher_review: requiresTeacherReview,
    total_points: totalPoints,
    is_placement_test: isPlacement,
    is_free: isFree,
    is_published: isPublished,
    unit_package_id: unitId && /^[0-9a-fA-F]{24}$/.test(unitId) ? unitId : null,
    lecture_id: lectureId && /^[0-9a-fA-F]{24}$/.test(lectureId) ? lectureId : null,
    questions
  };
});

export type CreateAssessmentDto = z.infer<typeof createAssessmentDtoSchema>;

