/**
 * Spider Math Educational Platform — Canonical 5-Level Academic Hierarchy Taxonomy
 * Version: v2.2
 *
 * 1. Curriculum Track (CURRICULUMS)
 *    └── 2. Grade Level (GRADE_LEVELS_BY_CURRICULUM)
 *        └── 3. Academic Term (ACADEMIC_TERMS)
 *            └── 4. Unit Package (UnitPackageModel)
 *                └── 5. Lectures & Assessments (LectureMaterialModel & AssessmentModel)
 */

export const CURRICULUMS = [
  'EGYPTIAN',
  'GULF',
  'INTERNATIONAL',
  'AMERICAN'
] as const;

export type CurriculumType = (typeof CURRICULUMS)[number];

export const ACADEMIC_TERMS = ['TERM_1', 'TERM_2'] as const;
export type AcademicTermType = (typeof ACADEMIC_TERMS)[number];

export const GRADE_LEVELS_BY_CURRICULUM: Record<CurriculumType, readonly string[]> = {
  // 1. المنهج المصري (من 1 ابتدائي إلى 3 ثانوي)
  EGYPTIAN: [
    'PRI_1', 'PRI_2', 'PRI_3', 'PRI_4', 'PRI_5', 'PRI_6',
    'PREP_1', 'PREP_2', 'PREP_3',
    'SEC_1', 'SEC_2', 'SEC_3'
  ],

  // 2. المنهج الخليجي (من الصف الأول الابتدائي إلى الثاني عشر)
  GULF: [
    'GRADE_1', 'GRADE_2', 'GRADE_3', 'GRADE_4', 'GRADE_5', 'GRADE_6',
    'GRADE_7', 'GRADE_8', 'GRADE_9',
    'GRADE_10', 'GRADE_11', 'GRADE_12'
  ],

  // 3. المناهج الدولية (American Curriculum & British Curriculum — Gr 1-12 & Year 1-13)
  INTERNATIONAL: [
    'US_GRADE_1', 'US_GRADE_2', 'US_GRADE_3', 'US_GRADE_4', 'US_GRADE_5',
    'US_GRADE_6', 'US_GRADE_7', 'US_GRADE_8',
    'US_GRADE_9', 'US_GRADE_10', 'US_GRADE_11', 'US_GRADE_12',
    'IGCSE_YEAR_1', 'IGCSE_YEAR_2', 'IGCSE_YEAR_3', 'IGCSE_YEAR_4', 'IGCSE_YEAR_5', 'IGCSE_YEAR_6',
    'IGCSE_YEAR_7', 'IGCSE_YEAR_8', 'IGCSE_YEAR_9',
    'IGCSE_YEAR_10', 'IGCSE_YEAR_11', 'IGCSE_YEAR_12', 'IGCSE_YEAR_13',
    'IGCSE_OL', 'IGCSE_AS', 'IGCSE_AL'
  ],

  // 4. الدبلومة الأمريكية (SAT • EST • ACT — اختبارات القبول الجامعي، مع إبقاء US_GRADE لدعم السجلات القديمة)
  AMERICAN: [
    'SAT', 'SAT_1', 'SAT_2', 'SAT_MATH',
    'EST_1', 'EST_2', 'EST_MATH',
    'ACT_1', 'ACT_2', 'ACT_MATH',
    'GRADE_9', 'GRADE_10', 'GRADE_11', 'GRADE_12',
    'US_GRADE_1', 'US_GRADE_2', 'US_GRADE_3', 'US_GRADE_4', 'US_GRADE_5', 'US_GRADE_6', 'US_GRADE_7', 'US_GRADE_8',
    'US_GRADE_9', 'US_GRADE_10', 'US_GRADE_11', 'US_GRADE_12'
  ]
} as const;

export const ALL_GRADE_LEVELS = [
  // Egyptian
  'PRI_1', 'PRI_2', 'PRI_3', 'PRI_4', 'PRI_5', 'PRI_6',
  'PREP_1', 'PREP_2', 'PREP_3',
  'SEC_1', 'SEC_2', 'SEC_3',

  // Gulf
  'GRADE_1', 'GRADE_2', 'GRADE_3', 'GRADE_4', 'GRADE_5', 'GRADE_6',
  'GRADE_7', 'GRADE_8', 'GRADE_9',
  'GRADE_10', 'GRADE_11', 'GRADE_12',

  // International
  'US_GRADE_1', 'US_GRADE_2', 'US_GRADE_3', 'US_GRADE_4', 'US_GRADE_5',
  'US_GRADE_6', 'US_GRADE_7', 'US_GRADE_8',
  'US_GRADE_9', 'US_GRADE_10', 'US_GRADE_11', 'US_GRADE_12',
  'IGCSE_YEAR_1', 'IGCSE_YEAR_2', 'IGCSE_YEAR_3', 'IGCSE_YEAR_4', 'IGCSE_YEAR_5', 'IGCSE_YEAR_6',
  'IGCSE_YEAR_7', 'IGCSE_YEAR_8', 'IGCSE_YEAR_9',
  'IGCSE_YEAR_10', 'IGCSE_YEAR_11', 'IGCSE_YEAR_12', 'IGCSE_YEAR_13',
  'IGCSE_OL', 'IGCSE_AS', 'IGCSE_AL',

  // American
  'SAT', 'SAT_1', 'SAT_2', 'SAT_MATH',
  'EST_1', 'EST_2', 'EST_MATH',
  'ACT_1', 'ACT_2', 'ACT_MATH'
] as const;

export type GradeLevelType = (typeof ALL_GRADE_LEVELS)[number] | string;

/**
 * Validates that a given gradeLevel belongs to the selected curriculum track.
 * Supports canonical grades, dynamic custom grades configured by teachers (e.g. QODORAT / GAT),
 * and custom grade identifiers.
 */
export function isValidGradeForCurriculum(curriculum?: CurriculumType | null, gradeLevel?: string | null): boolean {
  if (!curriculum || !gradeLevel) return false;
  if (!CURRICULUMS.includes(curriculum as any)) return false;
  const trimmed = typeof gradeLevel === 'string' ? gradeLevel.trim() : '';
  if (!trimmed) return false;

  // 1. Check canonical grades for this curriculum
  const validGrades = GRADE_LEVELS_BY_CURRICULUM[curriculum];
  if (Array.isArray(validGrades) && validGrades.includes(trimmed as any)) {
    return true;
  }

  // 2. If it belongs to the canonical grades of a DIFFERENT curriculum, reject cross-curriculum mismatch
  const isOtherCanonical = (ALL_GRADE_LEVELS as readonly string[]).includes(trimmed);
  if (isOtherCanonical) {
    return false;
  }

  // 3. Dynamic / custom grade code configured for this curriculum track (e.g. QODORAT, GAT, or custom stage grade)
  return /^[\w\u0600-\u06FF-]{1,64}$/.test(trimmed);
}

/**
 * Normalizes a curriculum identifier string cleanly without misclassifying US K-12 or IGCSE tracks.
 */
export function normalizeCurriculumCode(curriculum?: string | null): string {
  const clean = (curriculum || '').trim().toUpperCase();
  if (!clean) return '';
  if (clean === 'EGYPTIAN' || clean.includes('EGYPT') || clean.includes('مصر')) return 'EGYPTIAN';
  if (clean === 'GULF' || clean.includes('GULF') || clean.includes('خليج')) return 'GULF';
  if (clean === 'INTERNATIONAL' || clean.includes('INT') || clean.includes('IGCSE') || clean.includes('بريطان') || clean.includes('دول')) return 'INTERNATIONAL';
  if (clean === 'AMERICAN' || clean.includes('AMER') || clean.includes('أمر')) return 'AMERICAN';
  return clean;
}

/**
 * Normalizes a grade code cleanly without substring collisions (e.g. US_GRADE_12 vs GRADE_12).
 */
export function normalizeGradeCode(gradeLevel?: string | null): string {
  const clean = (gradeLevel || '').trim().toUpperCase();
  if (!clean) return '';
  if (/^(PRI|PREP|SEC)_\d+$/.test(clean) || /^US_GRADE_\d+$/.test(clean) || /^IGCSE_YEAR_\d+$/.test(clean) || /^GRADE_\d+$/.test(clean)) {
    return clean;
  }
  if (/^(SAT|EST|ACT)(?:_[12]|_MATH)?$/.test(clean)) {
    return clean;
  }
  if (clean === 'IGCSE_OL' || clean === 'IGCSE_AS' || clean === 'IGCSE_AL') {
    return clean;
  }
  return clean;
}

/**
 * Resolves canonical track for storage and matching: US K-12 grades (US_GRADE_1..US_GRADE_12)
 * belong to the INTERNATIONAL track (American Curriculum division), while UNIVERSITY entrance
 * tests (SAT, EST, ACT) belong to AMERICAN. Preserves compatibility with legacy records.
 */
export function getEffectiveCurriculumForRecord(curriculum?: string | null, gradeLevel?: string | null): string {
  const normCurr = normalizeCurriculumCode(curriculum);
  const normGrade = normalizeGradeCode(gradeLevel);
  if (normCurr === 'AMERICAN' && /^US_GRADE_\d+$/.test(normGrade)) {
    return 'INTERNATIONAL';
  }
  return normCurr;
}

/**
 * Returns all stored curriculum values equivalent to a student/unit pair for MongoDB queries.
 */
export function getCompatibleCurriculumsForQuery(curriculum?: string | null, gradeLevel?: string | null): string[] {
  const effective = getEffectiveCurriculumForRecord(curriculum, gradeLevel);
  const normCurr = normalizeCurriculumCode(curriculum);
  const normGrade = normalizeGradeCode(gradeLevel);

  if (/^US_GRADE_\d+$/.test(normGrade)) {
    return ['INTERNATIONAL', 'AMERICAN'];
  }
  if (effective && normCurr && effective !== normCurr) {
    return [effective, normCurr];
  }
  return effective ? [effective] : (normCurr ? [normCurr] : []);
}

/**
 * Checks whether a student curriculum + grade matches a target unit/assessment curriculum + grade.
 */
export function isAcademicTrackCompatible(
  studentCurriculum?: string | null,
  studentGrade?: string | null,
  targetCurriculum?: string | null,
  targetGrade?: string | null
): boolean {
  const sGrade = normalizeGradeCode(studentGrade);
  const tGrade = normalizeGradeCode(targetGrade);
  if (sGrade && tGrade && sGrade !== tGrade) {
    return false;
  }
  const effSCurr = getEffectiveCurriculumForRecord(studentCurriculum, studentGrade);
  const effTCurr = getEffectiveCurriculumForRecord(targetCurriculum, targetGrade);
  if (effSCurr && effTCurr && effSCurr !== effTCurr) {
    return false;
  }
  return true;
}

export * from './default-curricula-tracks.constant';
export * from './student-promotion.rules';
