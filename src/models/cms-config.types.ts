import { Schema, Document } from 'mongoose';
import {
  CURRICULUMS,
  CurriculumType,
  GradeLevelType,
  AcademicTermType
} from '../common/constants/curriculum-hierarchy.constant';

export interface IQualificationItem {
  title_ar: string;
  title_en: string;
  year?: string;
}

export interface ITeacherProfile {
  bio_ar: string;
  bio_en: string;
  qualifications: IQualificationItem[];
  hero_video_youtube_id?: string | null;
}

export interface IScheduleItem {
  curriculum: CurriculumType;
  grade_level: GradeLevelType;
  academic_term: AcademicTermType;
  days_ar: string;
  days_en?: string;
  dayOfWeek?: string;
  time_slot: string;
  lecture_subject?: string;
  is_active: boolean;
}

export interface IContactChannels {
  subscription_whatsapp: string;
  support_whatsapp: string;
  facebook_url?: string;
  youtube_channel_url?: string;
  telegram_url?: string;
}

export interface IAnalyticsSnapshot {
  active_students_count: number;
  total_leads_count: number;
  avg_watch_completion_pct: number;
  last_computed_at: Date;
}

export interface IGradeItem {
  code: string;
  titleAr: string;
  titleEn?: string;
  shortLabelAr?: string;
  shortLabelEn?: string;
  stageCode?: string;
  stageAr?: string;
  stageEn?: string;
  countryCode?: string;
  divisionCode?: string;
  isCustom?: boolean;
  order?: number;
}

export interface ICurriculumStageItem {
  code: string;
  nameAr: string;
  nameEn?: string;
  gradeCodes?: string[];
}

export interface ICurriculumDivisionItem {
  code: string;
  nameAr: string;
  nameEn?: string;
  iconName?: string;
  stages?: ICurriculumStageItem[];
}

export interface ICurriculumTrackItem {
  code: CurriculumType;
  nameAr: string;
  nameEn?: string;
  divisions?: ICurriculumDivisionItem[];
  grades: IGradeItem[];
}

export interface IHonorBoardItem {
  id?: string;
  rank: number;
  nameAr: string;
  nameEn?: string;
  systemAr: string;
  systemEn?: string;
  achievementAr: string;
  achievementEn?: string;
  locationAr?: string;
  locationEn?: string;
  xp?: number;
  accuracy?: number;
  badgeAr?: string;
  badgeEn?: string;
  avatarUrl?: string;
  is_active: boolean;
}

export interface ICmsConfig {
  singleton_key: string; // Strictly 'MAIN_SITE_CONFIG'
  hero_headline_ar: string;
  hero_headline_en?: string;
  hero_subheadline_ar: string;
  hero_subheadline_en?: string;
  hero_video_url?: string;
  announcement_banner_text: string;
  is_announcement_active: boolean;
  active_academic_year: string;
  active_academic_term: AcademicTermType;
  announcement_banner_text_en?: string;

  // Hero Section Bilingual Elements
  hero_badge_ar?: string;
  hero_badge_en?: string;
  hero_cta_primary_ar?: string;
  hero_cta_primary_en?: string;
  hero_cta_secondary_ar?: string;
  hero_cta_secondary_en?: string;

  // Teacher Profile Top-Level Bilingual
  teacher_name_ar?: string;
  teacher_name_en?: string;
  teacher_title_ar?: string;
  teacher_title_en?: string;
  teacher_bio_ar?: string;
  teacher_bio_en?: string;
  teacher_qualifications_ar?: string[];
  teacher_qualifications_en?: string[];
  teacher_whatsapp_cta_ar?: string;
  teacher_whatsapp_cta_en?: string;

  // About Section Headline
  about_headline_ar?: string;
  about_headline_en?: string;

  // Curriculum Section
  curriculum_badge_ar?: string;
  curriculum_badge_en?: string;
  curriculum_title_ar?: string;
  curriculum_title_en?: string;
  curriculum_subtitle_ar?: string;
  curriculum_subtitle_en?: string;

  // Placement Test Section
  placement_ribbon_ar?: string;
  placement_ribbon_en?: string;
  placement_badge_ar?: string;
  placement_badge_en?: string;
  placement_headline_ar?: string;
  placement_headline_en?: string;
  placement_subtitle_ar?: string;
  placement_subtitle_en?: string;
  placement_feature_1_ar?: string;
  placement_feature_1_en?: string;
  placement_feature_2_ar?: string;
  placement_feature_2_en?: string;
  placement_feature_3_ar?: string;
  placement_feature_3_en?: string;
  placement_cta_ar?: string;
  placement_cta_en?: string;

  // Schedules Section
  schedule_badge_ar?: string;
  schedule_badge_en?: string;
  schedule_title_ar?: string;
  schedule_title_en?: string;
  schedule_subtitle_ar?: string;
  schedule_subtitle_en?: string;

  // Pricing Section
  pricing_badge_ar?: string;
  pricing_badge_en?: string;
  pricing_title_ar?: string;
  pricing_title_en?: string;
  pricing_subtitle_ar?: string;
  pricing_subtitle_en?: string;

  // Hall of Fame / Honor Board Section
  hall_of_fame_badge_ar?: string;
  hall_of_fame_badge_en?: string;
  hall_of_fame_title_ar?: string;
  hall_of_fame_title_en?: string;
  hall_of_fame_subtitle_ar?: string;
  hall_of_fame_subtitle_en?: string;
  honor_cta_title_ar?: string;
  honor_cta_title_en?: string;
  honor_cta_subtitle_ar?: string;
  honor_cta_subtitle_en?: string;
  honor_cta_button_ar?: string;
  honor_cta_button_en?: string;
  honor_board_list?: IHonorBoardItem[];

  // Testimonials Section
  testimonials_badge_ar?: string;
  testimonials_badge_en?: string;
  testimonials_title_ar?: string;
  testimonials_title_en?: string;
  testimonials_subtitle_ar?: string;
  testimonials_subtitle_en?: string;

  teacher_profile: ITeacherProfile;
  schedules_table: IScheduleItem[];
  contact_channels: IContactChannels;
  analytics_snapshot: IAnalyticsSnapshot;
  active_grades: string[];
  landing_unit_ids?: string[];
  curricula_tracks?: ICurriculumTrackItem[];
  createdAt: Date;
  updatedAt: Date;
}

export interface ICmsConfigDocument extends ICmsConfig, Document<string> {}

export const QualificationItemSchema = new Schema<IQualificationItem>(
  {
    title_ar: { type: String, required: true, trim: true },
    title_en: { type: String, required: true, trim: true },
    year: { type: String, trim: true }
  },
  { _id: false }
);

export const ScheduleItemSchema = new Schema<IScheduleItem>(
  {
    curriculum: {
      type: String,
      enum: CURRICULUMS,
      required: true,
      default: 'EGYPTIAN'
    },
    grade_level: {
      type: String,
      required: true
    },
    academic_term: {
      type: String,
      required: true,
      default: 'TERM_1'
    },
    days_ar: { type: String, default: 'الأحد والثلاثاء', trim: true },
    days_en: { type: String, default: 'Sun & Tue', trim: true },
    dayOfWeek: { type: String, trim: true },
    time_slot: { type: String, required: true, trim: true },
    lecture_subject: { type: String, default: 'رياضيات متقدمة', trim: true },
    is_active: { type: Boolean, default: true }
  },
  { _id: true }
);

export const HonorBoardItemSchema = new Schema<IHonorBoardItem>(
  {
    id: { type: String },
    rank: { type: Number, required: true },
    nameAr: { type: String, required: true, trim: true },
    nameEn: { type: String, default: '', trim: true },
    systemAr: { type: String, required: true, trim: true },
    systemEn: { type: String, default: '', trim: true },
    achievementAr: { type: String, required: true, trim: true },
    achievementEn: { type: String, default: '', trim: true },
    locationAr: { type: String, default: '', trim: true },
    locationEn: { type: String, default: '', trim: true },
    xp: { type: Number, default: 0 },
    accuracy: { type: Number, default: 100 },
    badgeAr: { type: String, default: '', trim: true },
    badgeEn: { type: String, default: '', trim: true },
    avatarUrl: { type: String, default: '', trim: true },
    is_active: { type: Boolean, default: true }
  },
  { _id: true }
);
