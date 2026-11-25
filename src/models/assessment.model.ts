import { Schema, model, Document, Types } from 'mongoose';
import {
  CURRICULUMS,
  ACADEMIC_TERMS,
  CurriculumType,
  GradeLevelType,
  AcademicTermType
} from '../common/constants/curriculum-hierarchy.constant';

export const ASSESSMENT_TYPES = ['QUIZ', 'HOMEWORK', 'COMPREHENSIVE_EXAM'] as const;
export type AssessmentType = (typeof ASSESSMENT_TYPES)[number];

export const QUESTION_TYPES = ['MCQ', 'ESSAY_PHOTO', 'INPUT_TEXT'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

// Graphing calculator options strictly limited to NONE or DESMOS (GeoGebra completely excluded)
export const GRAPH_CALCULATORS = ['NONE', 'DESMOS'] as const;
export type GraphCalculatorType = (typeof GRAPH_CALCULATORS)[number];

/**
 * Embedded Question Item Schema
 */
export interface IQuestionItem {
  _id?: Types.ObjectId;
  question_type: QuestionType;
  question_text: string;

  // Direct Teacher Device Upload -> Compressed to WebP <= 150KB -> Cloudinary ('spider-math-questions/')
  question_image_url?: string | null;
  question_image_size_kb?: number | null;

  options: string[];
  correct_option_index?: number; // Stripped by default (select: false)
  accepted_answers?: string[]; // Teacher-defined probable answers for INPUT_TEXT (select: false)
  points: number;
  module_index?: 1 | 2;
  model_answer_text?: string; // Stripped by default (select: false)
  youtube_solution_url?: string | null; // Unprotected YouTube solution URL (select: false)
}

export interface IExtractionSource {
  file_url: string;
  file_urls?: string[];
  file_names?: string[];
  public_id?: string | null;
  public_ids?: string[];
  resource_type?: 'raw' | 'image';
  file_name: string;
  file_type: 'pdf' | 'image';
  page_number: number;
  total_pages: number;
  updated_at?: Date | null;
}

export interface IAssessment {
  unit_package_id?: Types.ObjectId | null;
  lecture_id?: Types.ObjectId | null;
  is_placement_test?: boolean;

  curriculum: CurriculumType;
  grade_level: GradeLevelType;
  academic_term: AcademicTermType;

  title_ar: string;
  title_en: string;
  assessment_type: AssessmentType;
  time_limit_minutes: number;
  is_multi_module?: boolean;
  module_1_time_minutes?: number | null;
  module_2_time_minutes?: number | null;
  pass_percentage?: number;
  min_expected_solve_sec: number; // Anti-cheat baseline timing
  max_attempts: number;
  available_from?: Date | null;
  available_until?: Date | null;

  graph_calculator: GraphCalculatorType;
  reference_sheet_url?: string | null;
  // Teacher-only lightweight cloud metadata for AI extraction source (PDF/images on Cloudinary, never binary in DB)
  extraction_source?: IExtractionSource | null;
  has_essay_questions: boolean;
  requires_teacher_review?: boolean;
  total_points: number;
  xp_reward: number;
  is_free?: boolean;
  is_published: boolean;

  questions: IQuestionItem[];
  createdAt: Date;
  updatedAt: Date;
}

export interface IAssessmentDocument extends IAssessment, Document<Types.ObjectId> {}

const QuestionItemSchema = new Schema<IQuestionItem>(
  {
    question_type: {
      type: String,
      enum: QUESTION_TYPES,
      required: true
    },
    question_text: {
      type: String,
      required: false,
      default: '',
      trim: true
    },
    question_image_url: {
      type: String,
      default: null,
      trim: true
    },
    question_image_size_kb: {
      type: Number,
      default: null
    },
    options: {
      type: [String],
      default: []
    },
    correct_option_index: {
      type: Number
    },
    accepted_answers: {
      type: [String],
      default: undefined
    },
    points: {
      type: Number,
      required: true,
      default: 1,
      min: 1
    },
    module_index: {
      type: Number,
      enum: [1, 2],
      default: 1
    },
    model_answer_text: {
      type: String
    },
    youtube_solution_url: {
      type: String,
      default: null,
      select: false,
      trim: true
    }
  },
  { _id: true }
);

const ExtractionSourceSchema = new Schema<IExtractionSource>(
  {
    file_url: {
      type: String,
      required: true,
      trim: true
    },
    file_urls: {
      type: [String],
      default: undefined
    },
    file_names: {
      type: [String],
      default: undefined
    },
    public_id: {
      type: String,
      default: null,
      trim: true
    },
    public_ids: {
      type: [String],
      default: undefined
    },
    resource_type: {
      type: String,
      enum: ['raw', 'image'],
      default: 'raw'
    },
    file_name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255
    },
    file_type: {
      type: String,
      enum: ['pdf', 'image'],
      required: true
    },
    page_number: {
      type: Number,
      default: 1,
      min: 1
    },
    total_pages: {
      type: Number,
      default: 1,
      min: 1
    },
    updated_at: {
      type: Date,
      default: () => new Date()
    }
  },
  { _id: false }
);

const AssessmentSchema = new Schema<IAssessmentDocument>(
  {
    unit_package_id: {
      type: Schema.Types.ObjectId,
      ref: 'UnitPackage',
      required: false,
      default: null,
      index: true
    },
    is_placement_test: {
      type: Boolean,
      default: false,
      index: true
    },
    lecture_id: {
      type: Schema.Types.ObjectId,
      ref: 'LectureMaterial',
      default: null,
      index: true
    },

    curriculum: {
      type: String,
      enum: CURRICULUMS,
      required: true,
      index: true
    },
    grade_level: {
      type: String,
      required: true,
      trim: true,
      index: true
    },
    academic_term: {
      type: String,
      enum: ACADEMIC_TERMS,
      required: true,
      index: true
    },

    title_ar: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150
    },
    title_en: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150
    },
    assessment_type: {
      type: String,
      enum: ASSESSMENT_TYPES,
      required: true,
      index: true
    },
    time_limit_minutes: {
      type: Number,
      required: true,
      default: 30,
      min: 1
    },
    is_multi_module: {
      type: Boolean,
      default: false,
      index: true
    },
    module_1_time_minutes: {
      type: Number,
      default: null,
      min: 1
    },
    module_2_time_minutes: {
      type: Number,
      default: null,
      min: 1
    },
    pass_percentage: {
      type: Number,
      default: 60,
      min: 0,
      max: 100
    },
    min_expected_solve_sec: {
      type: Number,
      default: 120, // Anti-cheat solve threshold
      min: 10
    },
    max_attempts: {
      type: Number,
      default: 1,
      min: 1
    },
    available_from: {
      type: Date,
      default: null
    },
    available_until: {
      type: Date,
      default: null
    },

    graph_calculator: {
      type: String,
      enum: GRAPH_CALCULATORS,
      default: 'NONE'
    },
    reference_sheet_url: {
      type: String,
      default: null,
      trim: true
    },
    extraction_source: {
      type: ExtractionSourceSchema,
      default: null,
      select: false
    },
    has_essay_questions: {
      type: Boolean,
      default: false
    },
    requires_teacher_review: {
      type: Boolean,
      default: false,
      index: true
    },
    total_points: {
      type: Number,
      required: true,
      default: 0,
      min: 0
    },
    xp_reward: {
      type: Number,
      default: 30,
      min: 0
    },
    is_free: {
      type: Boolean,
      default: false,
      index: true
    },
    is_published: {
      type: Boolean,
      default: true,
      index: true
    },
    questions: {
      type: [QuestionItemSchema],
      default: []
    }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

// Automatic Total Points Calculation Hook, Homework Free Exclusion & Essay Review Enforcer
AssessmentSchema.pre('save', function (this: any, next: any) {
  if (this.is_multi_module === true) {
    const mod1 = Number(this.module_1_time_minutes) || 35;
    const mod2 = Number(this.module_2_time_minutes) || 35;
    this.module_1_time_minutes = mod1;
    this.module_2_time_minutes = mod2;
    this.time_limit_minutes = mod1 + mod2;
  }
  if (this.assessment_type === 'HOMEWORK') {
    this.is_free = false;
  }
  if (Array.isArray(this.questions) && this.questions.length > 0) {
    const calculated = this.questions.reduce((sum: number, q: any) => sum + (Number(q.points) || 1), 0);
    if (!this.total_points || this.total_points !== calculated) {
      this.total_points = calculated;
    }
    const hasEssay = this.questions.some((q: any) => q.question_type === 'ESSAY_PHOTO');
    if (hasEssay) {
      this.has_essay_questions = true;
      this.requires_teacher_review = true;
    } else if (this.has_essay_questions) {
      this.requires_teacher_review = true;
    }
  }
  next();
});

// Unit & Lesson Quizzes/Homeworks Compound Index
AssessmentSchema.index({
  unit_package_id: 1,
  lecture_id: 1,
  assessment_type: 1,
  is_published: 1
});

// Fast Hierarchy Assessment Lookup
AssessmentSchema.index({
  curriculum: 1,
  grade_level: 1,
  academic_term: 1,
  assessment_type: 1
});

export const AssessmentModel = model<IAssessmentDocument>('Assessment', AssessmentSchema);
