import { Types } from 'mongoose';
import { PlacementAttemptModel } from '../../../models/placement-attempt.model';
import { LeadModel } from '../../../models/lead.model';
import { UnitPackageModel } from '../../../models/unit-package.model';
import { AssessmentModel } from '../../../models/assessment.model';

export class PublicDiscoveryService {
  /**
   * Retrieves the latest diagnostic placement attempt for an authenticated student.
   */
  public async getMyPlacementAttempt(studentId?: string, studentCode?: string) {
    let attempt = null;
    if (studentId && Types.ObjectId.isValid(studentId)) {
      attempt = await PlacementAttemptModel.findOne({
        linked_user_id: new Types.ObjectId(studentId)
      })
        .sort({ createdAt: -1 })
        .lean();

      if (!attempt) {
        const lead = await LeadModel.findOne({ user_id: new Types.ObjectId(studentId) }).lean();
        if (lead?.placement_test_attempt_id) {
          attempt = await PlacementAttemptModel.findById(lead.placement_test_attempt_id).lean();
        }
      }
    }

    if (!attempt && studentCode) {
      attempt = await PlacementAttemptModel.findOne({ student_code: studentCode })
        .sort({ createdAt: -1 })
        .lean();
    }

    if (!attempt) {
      return null;
    }

    return {
      attemptId: attempt._id,
      score: attempt.earned_score ?? attempt.correct_count,
      maxScore: attempt.max_score ?? attempt.total_questions,
      percentage: attempt.score_percentage,
      scorePercentage: attempt.score_percentage,
      passed: attempt.passed ?? attempt.score_percentage >= 50,
      academicLevelBadge: attempt.academic_level_badge,
      strengthsWeaknesses: attempt.strengths_weaknesses,
      curriculum: attempt.curriculum,
      gradeLevel: attempt.grade_level,
      academicTerm: attempt.academic_term,
      totalQuestions: attempt.total_questions,
      correctCount: attempt.correct_count,
      correctAnswersCount: attempt.correct_count,
      createdAt: attempt.createdAt
    };
  }

  /**
   * Returns published curriculum quizzes grouped by units for students & visitors.
   */
  public async getGradeQuizzes(params: {
    curriculum?: string;
    gradeLevel?: string;
    term?: string;
  }) {
    const { curriculum, gradeLevel, term } = params;
    if (!curriculum || !gradeLevel) {
      return { units: [], generalQuizzes: [] };
    }

    const unitFilter: Record<string, any> = {
      curriculum,
      grade_level: gradeLevel,
      is_published: true
    };
    if (term && term !== 'ALL_TERMS') {
      unitFilter.academic_term = term;
    }

    const units = await UnitPackageModel.find(unitFilter)
      .sort({ order_index: 1, createdAt: 1 })
      .select('_id title_ar title_en order_index package_type price_egp')
      .lean();

    const assessmentFilter: Record<string, any> = {
      curriculum,
      grade_level: gradeLevel,
      is_published: true,
      assessment_type: { $ne: 'HOMEWORK' }
    };
    if (term && term !== 'ALL_TERMS') {
      assessmentFilter.$or = [
        { academic_term: term },
        { academic_term: 'ALL_TERMS' },
        { academic_term: null },
        { academic_term: { $exists: false } }
      ];
    }

    const assessments = await AssessmentModel.find(assessmentFilter)
      .sort({ createdAt: 1 })
      .select(
        '_id title_ar title_en unit_package_id assessment_type time_limit_minutes total_points is_free is_placement_test xp_reward questions'
      )
      .lean();

    const unitMap = new Map<string, any[]>();
    const generalQuizzes: any[] = [];
    const unitIdsSet = new Set(units.map((u) => u._id.toString()));

    for (const a of assessments) {
      const item = {
        id: a._id.toString(),
        titleAr: a.title_ar,
        titleEn:
          !a.title_en || a.title_en.trim().toLowerCase() === 'unit package'
            ? a.title_ar
            : a.title_en.trim(),
        assessmentType: a.assessment_type,
        timeLimitMinutes: a.time_limit_minutes,
        totalPoints: a.total_points,
        questionsCount: a.questions?.length || 0,
        isFree: !!a.is_free,
        isPlacementTest: !!a.is_placement_test,
        requiresTeacherReview: !!(a as any).requires_teacher_review,
        hasEssayQuestions: !!(a as any).has_essay_questions,
        xpReward: a.xp_reward || 0
      };

      const uId = a.unit_package_id ? a.unit_package_id.toString() : null;
      if (uId && unitIdsSet.has(uId)) {
        const list = unitMap.get(uId) || [];
        list.push(item);
        unitMap.set(uId, list);
      } else {
        generalQuizzes.push(item);
      }
    }

    const groupedUnits = units.map((u) => ({
      unitId: u._id.toString(),
      titleAr: u.title_ar,
      titleEn:
        !u.title_en || u.title_en.trim().toLowerCase() === 'unit package'
          ? u.title_ar
          : u.title_en.trim(),
      orderIndex: u.order_index,
      packageType: u.package_type,
      priceEgp: u.price_egp,
      quizzes: unitMap.get(u._id.toString()) || []
    }));

    return {
      units: groupedUnits,
      generalQuizzes
    };
  }
}

export const publicDiscoveryService = new PublicDiscoveryService();
