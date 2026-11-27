import { Schema, model } from 'mongoose';
import { ACADEMIC_TERMS } from '../common/constants/curriculum-hierarchy.constant';
import {
  ICmsConfigDocument,
  QualificationItemSchema,
  ScheduleItemSchema,
  HonorBoardItemSchema
} from './cms-config.types';
import {
  DEFAULT_HONOR_BOARD_LIST,
  CMS_BILINGUAL_DEFAULTS
} from './cms-config.defaults';

export * from './cms-config.types';
export * from './cms-config.defaults';

const textField = (defaultVal: string) => ({
  type: String,
  default: defaultVal,
  trim: true
});

/**
 * Pure Landing Page CMS & Operational Configuration Schema
 * CRITICAL v2.2 RULE: ZERO SEO fields stored here.
 * All SEO tags (meta, title, sitemap, OpenGraph) are 100% code-managed in Angular SSR SeoMetaService.
 */
const CmsConfigSchema = new Schema<ICmsConfigDocument>(
  {
    singleton_key: {
      type: String,
      default: 'MAIN_SITE_CONFIG',
      unique: true,
      required: true,
      trim: true
    },
    hero_headline_ar: textField(CMS_BILINGUAL_DEFAULTS.hero_headline_ar),
    hero_headline_en: textField(CMS_BILINGUAL_DEFAULTS.hero_headline_en),
    hero_subheadline_ar: textField(CMS_BILINGUAL_DEFAULTS.hero_subheadline_ar),
    hero_subheadline_en: textField(CMS_BILINGUAL_DEFAULTS.hero_subheadline_en),
    hero_video_url: textField(CMS_BILINGUAL_DEFAULTS.hero_video_url),
    announcement_banner_text: textField(CMS_BILINGUAL_DEFAULTS.announcement_banner_text),
    is_announcement_active: {
      type: Boolean,
      default: true
    },
    announcement_banner_text_en: textField(CMS_BILINGUAL_DEFAULTS.announcement_banner_text_en),
    hero_badge_ar: textField(CMS_BILINGUAL_DEFAULTS.hero_badge_ar),
    hero_badge_en: textField(CMS_BILINGUAL_DEFAULTS.hero_badge_en),
    hero_cta_primary_ar: textField(CMS_BILINGUAL_DEFAULTS.hero_cta_primary_ar),
    hero_cta_primary_en: textField(CMS_BILINGUAL_DEFAULTS.hero_cta_primary_en),
    hero_cta_secondary_ar: textField(CMS_BILINGUAL_DEFAULTS.hero_cta_secondary_ar),
    hero_cta_secondary_en: textField(CMS_BILINGUAL_DEFAULTS.hero_cta_secondary_en),
    about_headline_ar: textField(CMS_BILINGUAL_DEFAULTS.about_headline_ar),
    about_headline_en: textField(CMS_BILINGUAL_DEFAULTS.about_headline_en),
    teacher_name_ar: textField(CMS_BILINGUAL_DEFAULTS.teacher_name_ar),
    teacher_name_en: textField(CMS_BILINGUAL_DEFAULTS.teacher_name_en),
    teacher_title_ar: textField(CMS_BILINGUAL_DEFAULTS.teacher_title_ar),
    teacher_title_en: textField(CMS_BILINGUAL_DEFAULTS.teacher_title_en),
    teacher_bio_ar: textField(CMS_BILINGUAL_DEFAULTS.teacher_bio_ar),
    teacher_bio_en: textField(CMS_BILINGUAL_DEFAULTS.teacher_bio_en),
    teacher_qualifications_ar: {
      type: [String],
      default: () => [...CMS_BILINGUAL_DEFAULTS.teacher_qualifications_ar]
    },
    teacher_qualifications_en: {
      type: [String],
      default: () => [...CMS_BILINGUAL_DEFAULTS.teacher_qualifications_en]
    },
    teacher_whatsapp_cta_ar: textField(CMS_BILINGUAL_DEFAULTS.teacher_whatsapp_cta_ar),
    teacher_whatsapp_cta_en: textField(CMS_BILINGUAL_DEFAULTS.teacher_whatsapp_cta_en),
    curriculum_badge_ar: textField(CMS_BILINGUAL_DEFAULTS.curriculum_badge_ar),
    curriculum_badge_en: textField(CMS_BILINGUAL_DEFAULTS.curriculum_badge_en),
    curriculum_title_ar: textField(CMS_BILINGUAL_DEFAULTS.curriculum_title_ar),
    curriculum_title_en: textField(CMS_BILINGUAL_DEFAULTS.curriculum_title_en),
    curriculum_subtitle_ar: textField(CMS_BILINGUAL_DEFAULTS.curriculum_subtitle_ar),
    curriculum_subtitle_en: textField(CMS_BILINGUAL_DEFAULTS.curriculum_subtitle_en),
    placement_ribbon_ar: textField(CMS_BILINGUAL_DEFAULTS.placement_ribbon_ar),
    placement_ribbon_en: textField(CMS_BILINGUAL_DEFAULTS.placement_ribbon_en),
    placement_badge_ar: textField(CMS_BILINGUAL_DEFAULTS.placement_badge_ar),
    placement_badge_en: textField(CMS_BILINGUAL_DEFAULTS.placement_badge_en),
    placement_headline_ar: textField(CMS_BILINGUAL_DEFAULTS.placement_headline_ar),
    placement_headline_en: textField(CMS_BILINGUAL_DEFAULTS.placement_headline_en),
    placement_subtitle_ar: textField(CMS_BILINGUAL_DEFAULTS.placement_subtitle_ar),
    placement_subtitle_en: textField(CMS_BILINGUAL_DEFAULTS.placement_subtitle_en),
    placement_feature_1_ar: textField(CMS_BILINGUAL_DEFAULTS.placement_feature_1_ar),
    placement_feature_1_en: textField(CMS_BILINGUAL_DEFAULTS.placement_feature_1_en),
    placement_feature_2_ar: textField(CMS_BILINGUAL_DEFAULTS.placement_feature_2_ar),
    placement_feature_2_en: textField(CMS_BILINGUAL_DEFAULTS.placement_feature_2_en),
    placement_feature_3_ar: textField(CMS_BILINGUAL_DEFAULTS.placement_feature_3_ar),
    placement_feature_3_en: textField(CMS_BILINGUAL_DEFAULTS.placement_feature_3_en),
    placement_cta_ar: textField(CMS_BILINGUAL_DEFAULTS.placement_cta_ar),
    placement_cta_en: textField(CMS_BILINGUAL_DEFAULTS.placement_cta_en),
    schedule_badge_ar: textField(CMS_BILINGUAL_DEFAULTS.schedule_badge_ar),
    schedule_badge_en: textField(CMS_BILINGUAL_DEFAULTS.schedule_badge_en),
    schedule_title_ar: textField(CMS_BILINGUAL_DEFAULTS.schedule_title_ar),
    schedule_title_en: textField(CMS_BILINGUAL_DEFAULTS.schedule_title_en),
    schedule_subtitle_ar: textField(CMS_BILINGUAL_DEFAULTS.schedule_subtitle_ar),
    schedule_subtitle_en: textField(CMS_BILINGUAL_DEFAULTS.schedule_subtitle_en),
    pricing_badge_ar: textField(CMS_BILINGUAL_DEFAULTS.pricing_badge_ar),
    pricing_badge_en: textField(CMS_BILINGUAL_DEFAULTS.pricing_badge_en),
    pricing_title_ar: textField(CMS_BILINGUAL_DEFAULTS.pricing_title_ar),
    pricing_title_en: textField(CMS_BILINGUAL_DEFAULTS.pricing_title_en),
    pricing_subtitle_ar: textField(CMS_BILINGUAL_DEFAULTS.pricing_subtitle_ar),
    pricing_subtitle_en: textField(CMS_BILINGUAL_DEFAULTS.pricing_subtitle_en),
    hall_of_fame_badge_ar: textField(CMS_BILINGUAL_DEFAULTS.hall_of_fame_badge_ar),
    hall_of_fame_badge_en: textField(CMS_BILINGUAL_DEFAULTS.hall_of_fame_badge_en),
    hall_of_fame_title_ar: textField(CMS_BILINGUAL_DEFAULTS.hall_of_fame_title_ar),
    hall_of_fame_title_en: textField(CMS_BILINGUAL_DEFAULTS.hall_of_fame_title_en),
    hall_of_fame_subtitle_ar: textField(CMS_BILINGUAL_DEFAULTS.hall_of_fame_subtitle_ar),
    hall_of_fame_subtitle_en: textField(CMS_BILINGUAL_DEFAULTS.hall_of_fame_subtitle_en),
    honor_cta_title_ar: textField(CMS_BILINGUAL_DEFAULTS.honor_cta_title_ar),
    honor_cta_title_en: textField(CMS_BILINGUAL_DEFAULTS.honor_cta_title_en),
    honor_cta_subtitle_ar: textField(CMS_BILINGUAL_DEFAULTS.honor_cta_subtitle_ar),
    honor_cta_subtitle_en: textField(CMS_BILINGUAL_DEFAULTS.honor_cta_subtitle_en),
    honor_cta_button_ar: textField(CMS_BILINGUAL_DEFAULTS.honor_cta_button_ar),
    honor_cta_button_en: textField(CMS_BILINGUAL_DEFAULTS.honor_cta_button_en),
    testimonials_badge_ar: textField(CMS_BILINGUAL_DEFAULTS.testimonials_badge_ar),
    testimonials_badge_en: textField(CMS_BILINGUAL_DEFAULTS.testimonials_badge_en),
    testimonials_title_ar: textField(CMS_BILINGUAL_DEFAULTS.testimonials_title_ar),
    testimonials_title_en: textField(CMS_BILINGUAL_DEFAULTS.testimonials_title_en),
    testimonials_subtitle_ar: textField(CMS_BILINGUAL_DEFAULTS.testimonials_subtitle_ar),
    testimonials_subtitle_en: textField(CMS_BILINGUAL_DEFAULTS.testimonials_subtitle_en),
    honor_board_list: {
      type: [HonorBoardItemSchema],
      default: () => DEFAULT_HONOR_BOARD_LIST
    },
    active_academic_year: textField('2026 / 2027'),
    active_academic_term: {
      type: String,
      enum: ACADEMIC_TERMS,
      default: 'TERM_1'
    },
    teacher_profile: {
      bio_ar: textField(''),
      bio_en: textField(''),
      qualifications: { type: [QualificationItemSchema], default: [] },
      hero_video_youtube_id: { type: String, default: null, trim: true }
    },
    schedules_table: {
      type: [ScheduleItemSchema],
      default: []
    },
    contact_channels: {
      subscription_whatsapp: { type: String, required: true, trim: true },
      support_whatsapp: { type: String, required: true, trim: true },
      facebook_url: textField(''),
      youtube_channel_url: textField(''),
      telegram_url: textField('')
    },
    analytics_snapshot: {
      active_students_count: { type: Number, default: 0, min: 0 },
      total_leads_count: { type: Number, default: 0, min: 0 },
      avg_watch_completion_pct: { type: Number, default: 0, min: 0, max: 100 },
      last_computed_at: { type: Date, default: Date.now }
    },
    active_grades: {
      type: [String],
      default: ['SEC_3']
    },
    landing_unit_ids: {
      type: [String],
      default: []
    },
    curricula_tracks: {
      type: [
        {
          code: { type: String, required: true },
          nameAr: { type: String, required: true },
          nameEn: { type: String, default: '' },
          divisions: [
            {
              code: { type: String, required: true },
              nameAr: { type: String, required: true },
              nameEn: { type: String, default: '' },
              iconName: { type: String, default: '' },
              stages: [
                {
                  code: { type: String, required: true },
                  nameAr: { type: String, required: true },
                  nameEn: { type: String, default: '' },
                  gradeCodes: { type: [String], default: [] }
                }
              ]
            }
          ],
          grades: [
            {
              code: { type: String, required: true },
              titleAr: { type: String, required: true },
              titleEn: { type: String, default: '' },
              nameAr: { type: String },
              shortLabelAr: { type: String },
              shortLabelEn: { type: String },
              stageCode: { type: String },
              stageAr: { type: String },
              stageEn: { type: String },
              countryCode: { type: String },
              divisionCode: { type: String },
              isCustom: { type: Boolean, default: false },
              order: { type: Number }
            }
          ]
        }
      ],
      default: []
    }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

export const CmsConfigModel = model<ICmsConfigDocument>('CmsConfig', CmsConfigSchema);
