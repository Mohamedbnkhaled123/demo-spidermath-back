import {
  CMS_BILINGUAL_DEFAULTS,
  DEFAULT_HONOR_BOARD_LIST
} from '../../../models/cms-config.defaults';
import { DEFAULT_CURRICULA_TRACKS } from '../../../common/constants/curriculum-hierarchy.constant';
import { UpdateCmsDto } from '../dto/update-cms.dto';

type BilingualDefaultKey = keyof typeof CMS_BILINGUAL_DEFAULTS;
type NormalizationMode = 'optional' | 'required' | 'truthy' | 'array';

interface ICmsBilingualFieldSpec {
  snake: BilingualDefaultKey;
  camel: string;
  mode: NormalizationMode;
}

const pickOptionalText = (val: unknown, fallback: string): string =>
  typeof val === 'string' ? val : fallback;

const pickRequiredText = (val: unknown, fallback: string): string =>
  typeof val === 'string' && val.trim().length > 0 ? val : fallback;

/**
 * Single declarative registry for all bilingual CMS fields, ensuring
 * normalizePublicLandingPayload and buildCmsUpdatePayload stay 100% synchronized.
 */
export const CMS_BILINGUAL_FIELD_SPECS: readonly ICmsBilingualFieldSpec[] = [
  { snake: 'hero_headline_ar', camel: 'heroHeadlineAr', mode: 'truthy' },
  { snake: 'hero_headline_en', camel: 'heroHeadlineEn', mode: 'truthy' },
  { snake: 'hero_subheadline_ar', camel: 'heroSubheadlineAr', mode: 'truthy' },
  { snake: 'hero_subheadline_en', camel: 'heroSubheadlineEn', mode: 'truthy' },
  { snake: 'announcement_banner_text', camel: 'announcementBannerText', mode: 'truthy' },
  { snake: 'announcement_banner_text_en', camel: 'announcementBannerTextEn', mode: 'truthy' },
  { snake: 'hero_badge_ar', camel: 'heroBadgeAr', mode: 'optional' },
  { snake: 'hero_badge_en', camel: 'heroBadgeEn', mode: 'optional' },
  { snake: 'hero_cta_primary_ar', camel: 'heroCtaPrimaryAr', mode: 'required' },
  { snake: 'hero_cta_primary_en', camel: 'heroCtaPrimaryEn', mode: 'required' },
  { snake: 'hero_cta_secondary_ar', camel: 'heroCtaSecondaryAr', mode: 'optional' },
  { snake: 'hero_cta_secondary_en', camel: 'heroCtaSecondaryEn', mode: 'optional' },
  { snake: 'about_headline_ar', camel: 'aboutHeadlineAr', mode: 'required' },
  { snake: 'about_headline_en', camel: 'aboutHeadlineEn', mode: 'required' },
  { snake: 'teacher_name_ar', camel: 'teacherNameAr', mode: 'truthy' },
  { snake: 'teacher_name_en', camel: 'teacherNameEn', mode: 'truthy' },
  { snake: 'teacher_title_ar', camel: 'teacherTitleAr', mode: 'truthy' },
  { snake: 'teacher_title_en', camel: 'teacherTitleEn', mode: 'truthy' },
  { snake: 'teacher_bio_ar', camel: 'teacherBioAr', mode: 'truthy' },
  { snake: 'teacher_bio_en', camel: 'teacherBioEn', mode: 'truthy' },
  { snake: 'teacher_qualifications_ar', camel: 'teacherQualificationsAr', mode: 'array' },
  { snake: 'teacher_qualifications_en', camel: 'teacherQualificationsEn', mode: 'array' },
  { snake: 'teacher_whatsapp_cta_ar', camel: 'teacherWhatsappCtaAr', mode: 'truthy' },
  { snake: 'teacher_whatsapp_cta_en', camel: 'teacherWhatsappCtaEn', mode: 'truthy' },
  { snake: 'curriculum_badge_ar', camel: 'curriculumBadgeAr', mode: 'optional' },
  { snake: 'curriculum_badge_en', camel: 'curriculumBadgeEn', mode: 'optional' },
  { snake: 'curriculum_title_ar', camel: 'curriculumTitleAr', mode: 'truthy' },
  { snake: 'curriculum_title_en', camel: 'curriculumTitleEn', mode: 'truthy' },
  { snake: 'curriculum_subtitle_ar', camel: 'curriculumSubtitleAr', mode: 'optional' },
  { snake: 'curriculum_subtitle_en', camel: 'curriculumSubtitleEn', mode: 'optional' },
  { snake: 'placement_ribbon_ar', camel: 'placementRibbonAr', mode: 'optional' },
  { snake: 'placement_ribbon_en', camel: 'placementRibbonEn', mode: 'optional' },
  { snake: 'placement_badge_ar', camel: 'placementBadgeAr', mode: 'optional' },
  { snake: 'placement_badge_en', camel: 'placementBadgeEn', mode: 'optional' },
  { snake: 'placement_headline_ar', camel: 'placementHeadlineAr', mode: 'truthy' },
  { snake: 'placement_headline_en', camel: 'placementHeadlineEn', mode: 'truthy' },
  { snake: 'placement_subtitle_ar', camel: 'placementSubtitleAr', mode: 'truthy' },
  { snake: 'placement_subtitle_en', camel: 'placementSubtitleEn', mode: 'truthy' },
  { snake: 'placement_feature_1_ar', camel: 'placementFeature1Ar', mode: 'optional' },
  { snake: 'placement_feature_1_en', camel: 'placementFeature1En', mode: 'optional' },
  { snake: 'placement_feature_2_ar', camel: 'placementFeature2Ar', mode: 'optional' },
  { snake: 'placement_feature_2_en', camel: 'placementFeature2En', mode: 'optional' },
  { snake: 'placement_feature_3_ar', camel: 'placementFeature3Ar', mode: 'optional' },
  { snake: 'placement_feature_3_en', camel: 'placementFeature3En', mode: 'optional' },
  { snake: 'placement_cta_ar', camel: 'placementCtaAr', mode: 'truthy' },
  { snake: 'placement_cta_en', camel: 'placementCtaEn', mode: 'truthy' },
  { snake: 'schedule_badge_ar', camel: 'scheduleBadgeAr', mode: 'truthy' },
  { snake: 'schedule_badge_en', camel: 'scheduleBadgeEn', mode: 'truthy' },
  { snake: 'schedule_title_ar', camel: 'scheduleTitleAr', mode: 'truthy' },
  { snake: 'schedule_title_en', camel: 'scheduleTitleEn', mode: 'truthy' },
  { snake: 'schedule_subtitle_ar', camel: 'scheduleSubtitleAr', mode: 'truthy' },
  { snake: 'schedule_subtitle_en', camel: 'scheduleSubtitleEn', mode: 'truthy' },
  { snake: 'pricing_badge_ar', camel: 'pricingBadgeAr', mode: 'truthy' },
  { snake: 'pricing_badge_en', camel: 'pricingBadgeEn', mode: 'truthy' },
  { snake: 'pricing_title_ar', camel: 'pricingTitleAr', mode: 'truthy' },
  { snake: 'pricing_title_en', camel: 'pricingTitleEn', mode: 'truthy' },
  { snake: 'pricing_subtitle_ar', camel: 'pricingSubtitleAr', mode: 'truthy' },
  { snake: 'pricing_subtitle_en', camel: 'pricingSubtitleEn', mode: 'truthy' },
  { snake: 'hall_of_fame_badge_ar', camel: 'hallOfFameBadgeAr', mode: 'optional' },
  { snake: 'hall_of_fame_badge_en', camel: 'hallOfFameBadgeEn', mode: 'optional' },
  { snake: 'hall_of_fame_title_ar', camel: 'hallOfFameTitleAr', mode: 'truthy' },
  { snake: 'hall_of_fame_title_en', camel: 'hallOfFameTitleEn', mode: 'truthy' },
  { snake: 'hall_of_fame_subtitle_ar', camel: 'hallOfFameSubtitleAr', mode: 'truthy' },
  { snake: 'hall_of_fame_subtitle_en', camel: 'hallOfFameSubtitleEn', mode: 'truthy' },
  { snake: 'honor_cta_title_ar', camel: 'honorCtaTitleAr', mode: 'required' },
  { snake: 'honor_cta_title_en', camel: 'honorCtaTitleEn', mode: 'required' },
  { snake: 'honor_cta_subtitle_ar', camel: 'honorCtaSubtitleAr', mode: 'required' },
  { snake: 'honor_cta_subtitle_en', camel: 'honorCtaSubtitleEn', mode: 'required' },
  { snake: 'honor_cta_button_ar', camel: 'honorCtaButtonAr', mode: 'required' },
  { snake: 'honor_cta_button_en', camel: 'honorCtaButtonEn', mode: 'required' },
  { snake: 'testimonials_badge_ar', camel: 'testimonialsBadgeAr', mode: 'optional' },
  { snake: 'testimonials_badge_en', camel: 'testimonialsBadgeEn', mode: 'optional' },
  { snake: 'testimonials_title_ar', camel: 'testimonialsTitleAr', mode: 'required' },
  { snake: 'testimonials_title_en', camel: 'testimonialsTitleEn', mode: 'required' },
  { snake: 'testimonials_subtitle_ar', camel: 'testimonialsSubtitleAr', mode: 'optional' },
  { snake: 'testimonials_subtitle_en', camel: 'testimonialsSubtitleEn', mode: 'optional' }
];

export function buildDefaultCmsSeed(): Record<string, unknown> {
  return {
    singleton_key: 'MAIN_SITE_CONFIG',
    hero_headline_ar: CMS_BILINGUAL_DEFAULTS.hero_headline_ar,
    hero_headline_en: CMS_BILINGUAL_DEFAULTS.hero_headline_en,
    hero_subheadline_ar: CMS_BILINGUAL_DEFAULTS.hero_subheadline_ar,
    hero_subheadline_en: CMS_BILINGUAL_DEFAULTS.hero_subheadline_en,
    announcement_banner_text: CMS_BILINGUAL_DEFAULTS.announcement_banner_text,
    is_announcement_active: true,
    active_academic_year: '2026 / 2027',
    active_academic_term: 'TERM_1',
    teacher_profile: {
      bio_ar: 'المهندسة هبة عبدالوهاب — متخصصة في تدريس الرياضيات للمناهج المصرية والخليجية والدولية والأمريكية بأحدث الأساليب التفاعلية.',
      bio_en: 'Eng. Heba Abdel-Wahab — Leading Mathematics Specialist across Egyptian, Gulf, International, and American Curriculums.',
      qualifications: [
        { title_ar: 'بكالوريوس الهندسة', title_en: 'B.Sc. in Engineering', year: '2016' },
        { title_ar: 'خبرة أكثر من 10 سنوات في تدريس الرياضيات', title_en: '10+ Years Teaching Mathematics' }
      ],
      hero_video_youtube_id: null
    },
    schedules_table: [],
    contact_channels: {
      subscription_whatsapp: '01012345678',
      support_whatsapp: '01012345678',
      facebook_url: 'https://facebook.com/spidermath',
      youtube_channel_url: 'https://youtube.com/@spidermath',
      telegram_url: 'https://t.me/spidermath'
    },
    analytics_snapshot: {
      active_students_count: 0,
      total_leads_count: 0,
      avg_watch_completion_pct: 0,
      last_computed_at: new Date()
    }
  };
}

export function normalizePublicLandingPayload(config: any): Record<string, any> {
  const normalized: Record<string, any> = { ...config };

  for (const spec of CMS_BILINGUAL_FIELD_SPECS) {
    const rawVal = config[spec.snake];
    const fallback = CMS_BILINGUAL_DEFAULTS[spec.snake];
    if (spec.mode === 'optional') {
      normalized[spec.camel] = pickOptionalText(rawVal, fallback as string);
    } else if (spec.mode === 'required') {
      normalized[spec.camel] = pickRequiredText(rawVal, fallback as string);
    } else if (spec.mode === 'array') {
      normalized[spec.camel] =
        Array.isArray(rawVal) && rawVal.length > 0 ? rawVal : [...(fallback as readonly string[])];
    } else {
      normalized[spec.camel] = rawVal || fallback;
    }
  }

  const resolvedHeroVideo = config.hero_video_url || config.teacher_profile?.hero_video_youtube_id || '';
  const resolvedHonorBoard =
    config.honor_board_list && config.honor_board_list.length > 0
      ? config.honor_board_list
      : DEFAULT_HONOR_BOARD_LIST;
  const resolvedTerm = config.active_academic_term || 'TERM_1';
  const resolvedActiveGrades = config.active_grades || ['SEC_3'];
  const resolvedLandingUnits = config.landing_unit_ids || [];
  const resolvedTracks = config.curricula_tracks || DEFAULT_CURRICULA_TRACKS;

  Object.assign(normalized, {
    heroVideoUrl: resolvedHeroVideo,
    hero_video_url: resolvedHeroVideo,
    isAnnouncementActive: config.is_announcement_active ?? true,
    honorBoardList: resolvedHonorBoard,
    honor_board_list: resolvedHonorBoard,
    activeAcademicYear: config.active_academic_year || '2026 / 2027',
    activeAcademicTerm: resolvedTerm,
    active_academic_term: resolvedTerm,
    supportWhatsapp: config.contact_channels?.support_whatsapp || '01012345678',
    supportTelegram: config.contact_channels?.telegram_url || '',
    facebookUrl: config.contact_channels?.facebook_url || '',
    youtubeUrl: config.contact_channels?.youtube_channel_url || '',
    contactChannels: config.contact_channels || {
      subscription_whatsapp: config.contact_channels?.support_whatsapp || '01012345678',
      support_whatsapp: config.contact_channels?.support_whatsapp || '01012345678',
      telegram_url: config.contact_channels?.telegram_url || '',
      facebook_url: config.contact_channels?.facebook_url || '',
      youtube_channel_url: config.contact_channels?.youtube_channel_url || ''
    },
    schedulesTable: (config.schedules_table || []).map((s: any) => ({
      curriculum: s.curriculum,
      gradeLevel: s.grade_level || s.gradeLevel,
      term: s.academic_term || s.term,
      dayOfWeek: s.dayOfWeek || s.days_ar,
      timeSlot: s.time_slot || s.timeSlot,
      lectureSubject: s.lecture_subject || s.lectureSubject || ''
    })),
    activeGrades: resolvedActiveGrades,
    active_grades: resolvedActiveGrades,
    landingUnitIds: resolvedLandingUnits,
    landing_unit_ids: resolvedLandingUnits,
    curriculaTracks: resolvedTracks,
    curricula_tracks: resolvedTracks
  });

  return normalized;
}

export function buildCmsUpdatePayload(dto: UpdateCmsDto): Record<string, unknown> {
  const updatePayload: Record<string, unknown> = {};
  const rawDto = dto as Record<string, any>;

  for (const spec of CMS_BILINGUAL_FIELD_SPECS) {
    const val = rawDto[spec.snake] ?? rawDto[spec.camel];
    if (val !== undefined) {
      updatePayload[spec.snake] = val;
    }
  }

  const heroVid = dto.hero_video_url ?? dto.heroVideoUrl;
  if (heroVid !== undefined) {
    updatePayload.hero_video_url = heroVid.trim();
    updatePayload['teacher_profile.hero_video_youtube_id'] = heroVid.trim();
  }

  const isBannerActive = dto.is_announcement_active ?? dto.isAnnouncementActive;
  if (isBannerActive !== undefined) updatePayload.is_announcement_active = isBannerActive;

  const year = dto.active_academic_year ?? dto.activeAcademicYear;
  if (year !== undefined) updatePayload.active_academic_year = year;

  const term = dto.active_academic_term ?? rawDto.activeAcademicTerm;
  if (term !== undefined) updatePayload.active_academic_term = term;

  const activeGrades = dto.active_grades ?? rawDto.activeGrades;
  if (activeGrades !== undefined && Array.isArray(activeGrades)) {
    updatePayload.active_grades = activeGrades;
  }

  const tracks = rawDto.curricula_tracks ?? rawDto.curriculaTracks;
  if (tracks !== undefined && Array.isArray(tracks)) {
    updatePayload.curricula_tracks = tracks;
  }

  if (dto.teacher_profile) {
    updatePayload.teacher_profile = dto.teacher_profile;
  }

  const landingUnits = rawDto.landing_unit_ids ?? rawDto.landingUnitIds;
  if (landingUnits !== undefined && Array.isArray(landingUnits)) {
    updatePayload.landing_unit_ids = landingUnits;
  }

  const scheds = dto.schedules_table ?? dto.schedulesTable;
  if (scheds && Array.isArray(scheds)) {
    updatePayload.schedules_table = scheds.map((s: any) => ({
      curriculum: s.curriculum || 'EGYPTIAN',
      grade_level: s.grade_level || s.gradeLevel || 'SEC_3',
      academic_term: s.academic_term || s.term || 'TERM_1',
      days_ar: s.days_ar || s.dayOfWeek || s.daysAr || 'الأحد والثلاثاء',
      days_en: s.days_en || s.daysEn || 'Sun & Tue',
      dayOfWeek: s.dayOfWeek || s.days_ar || 'الأحد والثلاثاء',
      time_slot: s.time_slot || s.timeSlot || '07:00 م - 09:00 م',
      lecture_subject: s.lecture_subject || s.lectureSubject || '',
      is_active: s.is_active ?? true
    }));
  }

  if (dto.contact_channels) {
    updatePayload.contact_channels = dto.contact_channels;
  } else {
    const whatsapp = dto.support_whatsapp ?? dto.supportWhatsapp;
    if (whatsapp !== undefined) {
      updatePayload['contact_channels.support_whatsapp'] = whatsapp;
      updatePayload['contact_channels.subscription_whatsapp'] = whatsapp;
    }

    const telegram = dto.support_telegram ?? dto.supportTelegram ?? dto.telegram_url ?? dto.telegramUrl;
    if (telegram !== undefined) {
      updatePayload['contact_channels.telegram_url'] = telegram;
    }

    const facebook = dto.facebook_url ?? dto.facebookUrl;
    if (facebook !== undefined) {
      updatePayload['contact_channels.facebook_url'] = facebook;
    }

    const youtube = dto.youtube_channel_url ?? dto.youtubeUrl;
    if (youtube !== undefined) {
      updatePayload['contact_channels.youtube_channel_url'] = youtube;
    }
  }

  const honorBoard = rawDto.honor_board_list ?? rawDto.honorBoardList;
  if (honorBoard !== undefined && Array.isArray(honorBoard)) {
    updatePayload.honor_board_list = honorBoard.map((h: any, idx: number) => ({
      id: h.id || `honor_${Date.now()}_${idx}`,
      rank: Number(h.rank) || idx + 1,
      nameAr: (h.nameAr || h.name_ar || '').trim(),
      nameEn: (h.nameEn || h.name_en || '').trim(),
      systemAr: (h.systemAr || h.system_ar || '').trim(),
      systemEn: (h.systemEn || h.system_en || '').trim(),
      achievementAr: (h.achievementAr || h.achievement_ar || '').trim(),
      achievementEn: (h.achievementEn || h.achievement_en || '').trim(),
      locationAr: (h.locationAr || h.location_ar || '').trim(),
      locationEn: (h.locationEn || h.location_en || '').trim(),
      xp: Number(h.xp) || 0,
      accuracy: Number(h.accuracy) || 100,
      badgeAr: (h.badgeAr || h.badge_ar || '').trim(),
      badgeEn: (h.badgeEn || h.badge_en || '').trim(),
      avatarUrl: (h.avatarUrl || h.avatar_url || '').trim(),
      is_active: h.is_active ?? h.isActive ?? true
    }));
  }

  return updatePayload;
}
