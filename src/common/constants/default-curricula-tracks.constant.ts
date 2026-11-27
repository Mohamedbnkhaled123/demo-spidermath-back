import type { CurriculumType } from './curriculum-hierarchy.constant';

export interface ICurriculumDivisionDefinition {
  code: string;
  nameAr: string;
  nameEn?: string;
  iconName?: string;
  stages?: Array<{
    code: string;
    nameAr: string;
    nameEn?: string;
    gradeCodes?: string[];
  }>;
}

export interface ICurriculumTrackDefinition {
  code: CurriculumType;
  nameAr: string;
  nameEn?: string;
  divisions?: ICurriculumDivisionDefinition[];
  grades: Array<{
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
  }>;
}

export const DEFAULT_CURRICULA_TRACKS: ICurriculumTrackDefinition[] = [
  {
    code: 'EGYPTIAN',
    nameAr: 'المنهج المصري',
    nameEn: 'Egyptian Curriculum',
    grades: [
      { code: 'SEC_3', titleAr: 'الصف الثالث الثانوي (Thanaweya)', titleEn: 'Secondary 3' },
      { code: 'SEC_2', titleAr: 'الصف الثاني الثانوي', titleEn: 'Secondary 2' },
      { code: 'SEC_1', titleAr: 'الصف الأول الثانوي', titleEn: 'Secondary 1' },
      { code: 'PREP_3', titleAr: 'الصف الثالث الإعدادي', titleEn: 'Prep 3' },
      { code: 'PREP_2', titleAr: 'الصف الثاني الإعدادي', titleEn: 'Prep 2' },
      { code: 'PREP_1', titleAr: 'الصف الأول الإعدادي', titleEn: 'Prep 1' },
      { code: 'PRI_6', titleAr: 'الصف السادس الابتدائي', titleEn: 'Primary 6' },
      { code: 'PRI_5', titleAr: 'الصف الخامس الابتدائي', titleEn: 'Primary 5' },
      { code: 'PRI_4', titleAr: 'الصف الرابع الابتدائي', titleEn: 'Primary 4' },
      { code: 'PRI_3', titleAr: 'الصف الثالث الابتدائي', titleEn: 'Primary 3' },
      { code: 'PRI_2', titleAr: 'الصف الثاني الابتدائي', titleEn: 'Primary 2' },
      { code: 'PRI_1', titleAr: 'الصف الأول الابتدائي', titleEn: 'Primary 1' }
    ]
  },
  {
    code: 'GULF',
    nameAr: 'المنهج الخليجي',
    nameEn: 'Gulf Curriculum',
    divisions: [
      {
        code: 'SA',
        nameAr: 'المملكة العربية السعودية',
        nameEn: 'Saudi Arabia',
        iconName: 'flag',
        stages: [
          { code: 'SECONDARY', nameAr: 'المرحلة الثانوية', nameEn: 'Secondary Stage' },
          { code: 'INTERMEDIATE', nameAr: 'المرحلة المتوسطة', nameEn: 'Intermediate Stage' },
          { code: 'PRIMARY', nameAr: 'المرحلة الابتدائية', nameEn: 'Primary Stage' }
        ]
      },
      {
        code: 'QA',
        nameAr: 'دولة قطر',
        nameEn: 'Qatar',
        iconName: 'flag',
        stages: [
          { code: 'SECONDARY', nameAr: 'المرحلة الثانوية', nameEn: 'Secondary Stage' },
          { code: 'PREPARATORY', nameAr: 'المرحلة الإعدادية', nameEn: 'Preparatory Stage' },
          { code: 'PRIMARY', nameAr: 'المرحلة الابتدائية', nameEn: 'Primary Stage' }
        ]
      },
      {
        code: 'AE',
        nameAr: 'الإمارات العربية المتحدة',
        nameEn: 'United Arab Emirates',
        iconName: 'flag',
        stages: [
          { code: 'CYCLE_3', nameAr: 'الحلقة 3 (المرحلة الثانوية)', nameEn: 'Cycle 3' },
          { code: 'CYCLE_2', nameAr: 'الحلقة 2 (المرحلة المتوسطة)', nameEn: 'Cycle 2' },
          { code: 'CYCLE_1', nameAr: 'الحلقة 1 (المرحلة الابتدائية)', nameEn: 'Cycle 1' }
        ]
      },
      {
        code: 'KW',
        nameAr: 'دولة الكويت',
        nameEn: 'Kuwait',
        iconName: 'flag',
        stages: [
          { code: 'SECONDARY', nameAr: 'المرحلة الثانوية', nameEn: 'Secondary Stage' },
          { code: 'INTERMEDIATE', nameAr: 'المرحلة المتوسطة', nameEn: 'Intermediate Stage' },
          { code: 'PRIMARY', nameAr: 'المرحلة الابتدائية', nameEn: 'Primary Stage' }
        ]
      }
    ],
    grades: [
      { code: 'GRADE_12', titleAr: 'الصف الثاني عشر (توجيهي)', titleEn: 'Grade 12' },
      { code: 'GRADE_11', titleAr: 'الصف الحادي عشر', titleEn: 'Grade 11' },
      { code: 'GRADE_10', titleAr: 'الصف العاشر', titleEn: 'Grade 10' },
      { code: 'GRADE_9', titleAr: 'الصف التاسع (ثالث متوسط)', titleEn: 'Grade 9' },
      { code: 'GRADE_8', titleAr: 'الصف الثامن (ثاني متوسط)', titleEn: 'Grade 8' },
      { code: 'GRADE_7', titleAr: 'الصف السابع (أول متوسط)', titleEn: 'Grade 7' },
      { code: 'GRADE_6', titleAr: 'الصف السادس الابتدائي', titleEn: 'Grade 6' },
      { code: 'GRADE_5', titleAr: 'الصف الخامس الابتدائي', titleEn: 'Grade 5' },
      { code: 'GRADE_4', titleAr: 'الصف الرابع الابتدائي', titleEn: 'Grade 4' },
      { code: 'GRADE_3', titleAr: 'الصف الثالث الابتدائي', titleEn: 'Grade 3' },
      { code: 'GRADE_2', titleAr: 'الصف الثاني الابتدائي', titleEn: 'Grade 2' },
      { code: 'GRADE_1', titleAr: 'الصف الأول الابتدائي', titleEn: 'Grade 1' }
    ]
  },
  {
    code: 'INTERNATIONAL',
    nameAr: 'المناهج الدولية',
    nameEn: 'International Curriculum',
    divisions: [
      {
        code: 'AMERICAN_CURRICULUM',
        nameAr: 'المنهج الأمريكي',
        nameEn: 'American Curriculum',
        iconName: 'award',
        stages: [
          { code: 'ELEMENTARY_SCHOOL', nameAr: 'المرحلة الابتدائية (Elementary School)', nameEn: 'Elementary School' },
          { code: 'MIDDLE_SCHOOL', nameAr: 'المرحلة المتوسطة (Middle School)', nameEn: 'Middle School' },
          { code: 'HIGH_SCHOOL', nameAr: 'المرحلة الثانوية (High School)', nameEn: 'High School' }
        ]
      },
      {
        code: 'BRITISH_CURRICULUM',
        nameAr: 'المنهج البريطاني',
        nameEn: 'British Curriculum',
        iconName: 'graduation-cap',
        stages: [
          { code: 'PRIMARY_KS1', nameAr: 'المرحلة الابتدائية (Primary Key Stage 1)', nameEn: 'Primary Key Stage 1' },
          { code: 'PRIMARY_KS2', nameAr: 'المرحلة الابتدائية (Primary Key Stage 2)', nameEn: 'Primary Key Stage 2' },
          { code: 'SECONDARY_KS3', nameAr: 'المرحلة الثانوية الدنيا (Secondary Key Stage 3)', nameEn: 'Secondary Key Stage 3' },
          { code: 'KS4_IGCSE', nameAr: 'مرحلة IGCSE (Key Stage 4 IGCSE)', nameEn: 'Key Stage 4 IGCSE' },
          { code: 'SIXTH_FORM_ALEVEL', nameAr: 'المرحلة المتقدمة (Sixth Form A-Level)', nameEn: 'Sixth Form A-Level' }
        ]
      }
    ],
    grades: [
      // British Curriculum
      { code: 'IGCSE_AL', titleAr: 'A-Level Mathematics (9709)', titleEn: 'Cambridge / Edexcel A-Level' },
      { code: 'IGCSE_AS', titleAr: 'AS-Level Pure & Mechanics', titleEn: 'AS-Level Math' },
      { code: 'IGCSE_YEAR_13', titleAr: 'السنة الثالثة عشرة (Sixth Form - Year 13)', titleEn: 'Year 13' },
      { code: 'IGCSE_YEAR_12', titleAr: 'السنة الثانية عشرة (Sixth Form - Year 12)', titleEn: 'Year 12' },
      { code: 'IGCSE_OL', titleAr: 'O-Level Extended Math (0580)', titleEn: 'IGCSE O-Level' },
      { code: 'IGCSE_YEAR_11', titleAr: 'السنة الحادية عشرة (Key Stage 4 - Year 11)', titleEn: 'Year 11' },
      { code: 'IGCSE_YEAR_10', titleAr: 'السنة العاشرة (Key Stage 4 - Year 10)', titleEn: 'Year 10' },
      { code: 'IGCSE_YEAR_9', titleAr: 'السنة التاسعة (Year 9 / Checkpoint)', titleEn: 'Year 9' },
      { code: 'IGCSE_YEAR_8', titleAr: 'السنة الثامنة (Year 8)', titleEn: 'Year 8' },
      { code: 'IGCSE_YEAR_7', titleAr: 'السنة السابعة (Year 7)', titleEn: 'Year 7' },
      { code: 'IGCSE_YEAR_6', titleAr: 'السنة السادسة (Year 6)', titleEn: 'Year 6' },
      { code: 'IGCSE_YEAR_5', titleAr: 'السنة الخامسة (Year 5)', titleEn: 'Year 5' },
      { code: 'IGCSE_YEAR_4', titleAr: 'السنة الرابعة (Year 4)', titleEn: 'Year 4' },
      { code: 'IGCSE_YEAR_3', titleAr: 'السنة الثالثة (Year 3)', titleEn: 'Year 3' },
      { code: 'IGCSE_YEAR_2', titleAr: 'السنة الثانية (Year 2)', titleEn: 'Year 2' },
      { code: 'IGCSE_YEAR_1', titleAr: 'السنة الأولى (Year 1)', titleEn: 'Year 1' },
      // American Curriculum
      { code: 'US_GRADE_12', titleAr: 'الصف الثاني عشر الأمريكي (Grade 12)', titleEn: 'Grade 12' },
      { code: 'US_GRADE_11', titleAr: 'الصف الحادي عشر الأمريكي (Grade 11)', titleEn: 'Grade 11' },
      { code: 'US_GRADE_10', titleAr: 'الصف العاشر الأمريكي (Grade 10)', titleEn: 'Grade 10' },
      { code: 'US_GRADE_9', titleAr: 'الصف التاسع الأمريكي (Grade 9)', titleEn: 'Grade 9' },
      { code: 'US_GRADE_8', titleAr: 'الصف الثامن الأمريكي (Grade 8)', titleEn: 'Grade 8' },
      { code: 'US_GRADE_7', titleAr: 'الصف السابع الأمريكي (Grade 7)', titleEn: 'Grade 7' },
      { code: 'US_GRADE_6', titleAr: 'الصف السادس الأمريكي (Grade 6)', titleEn: 'Grade 6' },
      { code: 'US_GRADE_5', titleAr: 'الصف الخامس الأمريكي (Grade 5)', titleEn: 'Grade 5' },
      { code: 'US_GRADE_4', titleAr: 'الصف الرابع الأمريكي (Grade 4)', titleEn: 'Grade 4' },
      { code: 'US_GRADE_3', titleAr: 'الصف الثالث الأمريكي (Grade 3)', titleEn: 'Grade 3' },
      { code: 'US_GRADE_2', titleAr: 'الصف الثاني الأمريكي (Grade 2)', titleEn: 'Grade 2' },
      { code: 'US_GRADE_1', titleAr: 'الصف الأول الأمريكي (Grade 1)', titleEn: 'Grade 1' }
    ]
  },
  {
    code: 'AMERICAN',
    nameAr: 'SAT / الأمريكية',
    nameEn: 'American Diploma (SAT)',
    grades: [
      { code: 'SAT_MATH', titleAr: 'Digital SAT Math (Hard Modules)', titleEn: 'SAT Digital Math' },
      { code: 'ACT_MATH', titleAr: 'ACT Math Mastery', titleEn: 'ACT Mathematics' },
      { code: 'EST_MATH', titleAr: 'EST I & EST II Math', titleEn: 'EST Math' },
      { code: 'GRADE_12', titleAr: 'الصف الثاني عشر الأمريكي (Grade 12)', titleEn: 'Grade 12' },
      { code: 'GRADE_11', titleAr: 'الصف الحادي عشر الأمريكي (Grade 11)', titleEn: 'Grade 11' },
      { code: 'GRADE_10', titleAr: 'الصف العاشر الأمريكي (Grade 10)', titleEn: 'Grade 10' },
      { code: 'GRADE_9', titleAr: 'الصف التاسع الأمريكي (Grade 9)', titleEn: 'Grade 9' },
      { code: 'US_GRADE_8', titleAr: 'الصف الثامن الأمريكي (Grade 8)', titleEn: 'Grade 8' },
      { code: 'US_GRADE_7', titleAr: 'الصف السابع الأمريكي (Grade 7)', titleEn: 'Grade 7' },
      { code: 'US_GRADE_6', titleAr: 'الصف السادس الأمريكي (Grade 6)', titleEn: 'Grade 6' },
      { code: 'US_GRADE_5', titleAr: 'الصف الخامس الأمريكي (Grade 5)', titleEn: 'Grade 5' },
      { code: 'US_GRADE_4', titleAr: 'الصف الرابع الأمريكي (Grade 4)', titleEn: 'Grade 4' },
      { code: 'US_GRADE_3', titleAr: 'الصف الثالث الأمريكي (Grade 3)', titleEn: 'Grade 3' },
      { code: 'US_GRADE_2', titleAr: 'الصف الثاني الأمريكي (Grade 2)', titleEn: 'Grade 2' },
      { code: 'US_GRADE_1', titleAr: 'الصف الأول الأمريكي (Grade 1)', titleEn: 'Grade 1' }
    ]
  }
];

export const INTL_DIVISION_GRADES: Record<string, readonly string[]> = {
  AMERICAN_CURRICULUM: [
    'US_GRADE_1', 'US_GRADE_2', 'US_GRADE_3', 'US_GRADE_4',
    'US_GRADE_5', 'US_GRADE_6', 'US_GRADE_7', 'US_GRADE_8',
    'US_GRADE_9', 'US_GRADE_10', 'US_GRADE_11', 'US_GRADE_12'
  ],
  BRITISH_CURRICULUM: [
    'IGCSE_YEAR_1', 'IGCSE_YEAR_2', 'IGCSE_YEAR_3', 'IGCSE_YEAR_4',
    'IGCSE_YEAR_5', 'IGCSE_YEAR_6', 'IGCSE_YEAR_7', 'IGCSE_YEAR_8',
    'IGCSE_YEAR_9', 'IGCSE_YEAR_10', 'IGCSE_YEAR_11', 'IGCSE_YEAR_12',
    'IGCSE_YEAR_13', 'IGCSE_OL', 'IGCSE_AS', 'IGCSE_AL'
  ]
};

export const GRADE_LABELS_AR: Record<string, string> = {
  PRI_1: 'الصف الأول الابتدائي',
  PRI_2: 'الصف الثاني الابتدائي',
  PRI_3: 'الصف الثالث الابتدائي',
  PRI_4: 'الصف الرابع الابتدائي',
  PRI_5: 'الصف الخامس الابتدائي',
  PRI_6: 'الصف السادس الابتدائي',
  PREP_1: 'الصف الأول الإعدادي',
  PREP_2: 'الصف الثاني الإعدادي',
  PREP_3: 'الصف الثالث الإعدادي',
  SEC_1: 'الصف الأول الثانوي',
  SEC_2: 'الصف الثاني الثانوي',
  SEC_3: 'الصف الثالث الثانوي (ثانوية عامة)',
  GRADE_1: 'الصف الأول الابتدائي',
  GRADE_2: 'الصف الثاني الابتدائي',
  GRADE_3: 'الصف الثالث الابتدائي',
  GRADE_4: 'الصف الرابع الابتدائي',
  GRADE_5: 'الصف الخامس الابتدائي',
  GRADE_6: 'الصف السادس الابتدائي',
  GRADE_7: 'الصف السابع (أول متوسط)',
  GRADE_8: 'الصف الثامن (ثاني متوسط)',
  GRADE_9: 'الصف التاسع (ثالث متوسط)',
  GRADE_10: 'الصف العاشر',
  GRADE_11: 'الصف الحادي عشر',
  GRADE_12: 'الصف الثاني عشر (توجيهي)',
  IGCSE_YEAR_1: 'السنة الأولى (Year 1)',
  IGCSE_YEAR_2: 'السنة الثانية (Year 2)',
  IGCSE_YEAR_3: 'السنة الثالثة (Year 3)',
  IGCSE_YEAR_4: 'السنة الرابعة (Year 4)',
  IGCSE_YEAR_5: 'السنة الخامسة (Year 5)',
  IGCSE_YEAR_6: 'السنة السادسة (Year 6)',
  IGCSE_YEAR_7: 'السنة السابعة (Year 7)',
  IGCSE_YEAR_8: 'السنة الثامنة (Year 8)',
  IGCSE_YEAR_9: 'السنة التاسعة (Year 9)',
  IGCSE_OL: 'O-Level Extended Math',
  IGCSE_AS: 'AS-Level Mathematics',
  IGCSE_AL: 'A-Level Mathematics (9709)',
  US_GRADE_1: 'الصف الأول الأمريكي',
  US_GRADE_2: 'الصف الثاني الأمريكي',
  US_GRADE_3: 'الصف الثالث الأمريكي',
  US_GRADE_4: 'الصف الرابع الأمريكي',
  US_GRADE_5: 'الصف الخامس الأمريكي',
  US_GRADE_6: 'الصف السادس الأمريكي',
  US_GRADE_7: 'الصف السابع الأمريكي',
  US_GRADE_8: 'الصف الثامن الأمريكي',
  SAT_1: 'Digital SAT Math',
  SAT_2: 'SAT Subject Math',
  SAT_MATH: 'Digital SAT Math',
  ACT_MATH: 'ACT Mathematics',
  EST_MATH: 'EST I & II Math'
};

export const CURRICULUM_LABELS_AR: Record<string, string> = {
  EGYPTIAN: 'المنهج المصري',
  GULF: 'المنهج الخليجي',
  INTERNATIONAL: 'الشهادة البريطانية (IGCSE)',
  AMERICAN: 'الدبلومة الأمريكية (SAT / EST)'
};

export function formatArabicStudentStage(curriculum?: string, gradeLevel?: string): string {
  const gLabel = gradeLevel ? (GRADE_LABELS_AR[gradeLevel] || gradeLevel) : '';
  const cLabel = curriculum ? (CURRICULUM_LABELS_AR[curriculum] || curriculum) : '';

  if (gLabel && cLabel) return `${gLabel} • ${cLabel}`;
  return gLabel || cLabel || 'طالب المنصة';
}
