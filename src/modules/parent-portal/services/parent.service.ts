import { Types } from 'mongoose';
import { UserModel } from '../../../models/user.model';
import { SubscriptionModel } from '../../../models/subscription.model';
import { WatchProgressModel } from '../../../models/watch-progress.model';
import { SubmissionModel } from '../../../models/submission.model';
import { LectureMaterialModel } from '../../../models/lecture-material.model';
import { UnitPackageModel } from '../../../models/unit-package.model';
import { ROLES, UserRole } from '../../../common/constants/roles.constant';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { PresenceTrackerService, IPresenceStatusResponse } from './presence-tracker.service';
import { GamificationService } from '../../gamification-alerts/services/gamification.service';

export interface IChildSummaryItem {
  studentId: string;
  fullName: string;
  studentCode?: string;
  curriculum?: string;
  gradeLevel?: string;
  academicTerm?: string;
  avatarUrl?: string | null;
  totalXp: number;
  badgeLevel: string;
  hasActiveSubscription: boolean;
  activeUnitsCount?: number;
  lastSeenAt?: Date | null;
  isOnline?: boolean;
  presence: IPresenceStatusResponse;
}

export class ParentService {
  /**
   * Retrieves all linked children for the parent with instant RAM presence.
   * GET /api/v1/parent/children-list
   */
  async getChildrenList(parentId: string): Promise<{ children: IChildSummaryItem[]; totalChildren: number }> {
    const parent = await UserModel.findById(parentId).lean();
    if (!parent) {
      throw new AppError('Parent account not found', 404, ERROR_CODES.NOT_FOUND_404);
    }

    const linkedIds: Types.ObjectId[] = (parent.linked_children ?? []).map(
      (id) => new Types.ObjectId(id)
    );

    // Auto-discover any children registered with parent's phone number
    if (parent.phone) {
      const childrenByPhone = await UserModel.find({
        parent_phone: parent.phone,
        role: ROLES.STUDENT
      })
        .select('_id')
        .lean();

      childrenByPhone.forEach((c) => {
        if (!linkedIds.some((id) => id.equals(c._id as Types.ObjectId))) {
          linkedIds.push(c._id as Types.ObjectId);
        }
      });
    }

    if (linkedIds.length === 0) {
      return { children: [], totalChildren: 0 };
    }

    const students = await UserModel.find({
      _id: { $in: linkedIds },
      role: ROLES.STUDENT
    })
      .select('full_name student_code curriculum grade_level academic_term avatar_url total_xp has_active_subscription last_seen_at')
      .lean();

    const children: IChildSummaryItem[] = await Promise.all(
      students.map(async (student) => {
        const studentIdStr = (student._id as Types.ObjectId).toString();
        const rawPresence = PresenceTrackerService.getPresence(studentIdStr);
        const lastSeenAt = rawPresence.lastHeartbeatAt || (student as any).last_seen_at || null;
        const diff = lastSeenAt ? Date.now() - new Date(lastSeenAt).getTime() : Infinity;
        const isOnline = rawPresence.isOnline || (!!lastSeenAt && diff >= -60 * 1000 && diff < 3 * 60 * 1000);
        const presence: IPresenceStatusResponse = {
          ...rawPresence,
          isOnline,
          activityType: isOnline && rawPresence.activityType === 'OFFLINE' ? 'IDLE' : rawPresence.activityType,
          lastSeenAt
        };
        const badgeLevel = GamificationService.calculateBadgeLevel(student.total_xp);
        const activeUnitsCount = await SubscriptionModel.countDocuments({
          student_id: student._id,
          subscription_status: 'ACTIVE',
          expires_at: { $gt: new Date() }
        });

        return {
          studentId: studentIdStr,
          fullName: student.full_name,
          studentCode: student.student_code,
          curriculum: student.curriculum,
          gradeLevel: student.grade_level,
          academicTerm: student.academic_term,
          avatarUrl: student.avatar_url,
          totalXp: student.total_xp,
          badgeLevel,
          hasActiveSubscription: student.has_active_subscription || activeUnitsCount > 0,
          activeUnitsCount,
          lastSeenAt,
          isOnline,
          presence
        };
      })
    );

    return {
      children,
      totalChildren: children.length
    };
  }

  /**
   * Retrieves comprehensive 360-degree academic report for a child.
   * Verifies parent ownership, returns attendance metrics, video progress, and graded exams with clickable YouTube feedback.
   * GET /api/v1/parent/child/:studentId/full-report
   */
  async getChildFullReport(parentId: string, parentRole: UserRole, studentId: string) {
    const student = await UserModel.findById(studentId).lean();
    if (!student || student.role !== ROLES.STUDENT) {
      throw new AppError('Student not found', 404, ERROR_CODES.STUDENT_NOT_FOUND_404);
    }

    // Verify parent-child relationship (Super Admin bypasses check)
    if (parentRole !== ROLES.SUPER_ADMIN) {
      const parent = await UserModel.findById(parentId).lean();
      if (!parent) {
        throw new AppError('Parent account not found', 404, ERROR_CODES.NOT_FOUND_404);
      }

      const isLinked = (parent.linked_children ?? []).some((id) => id.toString() === studentId);
      const isPhoneMatched = parent.phone && student.parent_phone === parent.phone;

      if (!isLinked && !isPhoneMatched) {
        throw new AppError(
          'Unauthorized: You are not authorized to view this student’s report',
          403,
          ERROR_CODES.FORBIDDEN_403
        );
      }
    }

    // 1. Live Presence & Last Seen Window
    const rawPresence = PresenceTrackerService.getPresence(studentId);
    const lastSeenAt = rawPresence.lastHeartbeatAt || (student as any).last_seen_at || null;
    const diff = lastSeenAt ? Date.now() - new Date(lastSeenAt).getTime() : Infinity;
    const isOnline = rawPresence.isOnline || (!!lastSeenAt && diff >= -60 * 1000 && diff < 3 * 60 * 1000);
    const presence: IPresenceStatusResponse = {
      ...rawPresence,
      isOnline,
      activityType: isOnline && rawPresence.activityType === 'OFFLINE' ? 'IDLE' : rawPresence.activityType,
      lastSeenAt
    };

    // 2. Active Subscriptions
    const subscriptions = await SubscriptionModel.find({
      student_id: new Types.ObjectId(studentId),
      subscription_status: 'ACTIVE'
    })
      .populate('unit_package_id', 'title_ar title_en unit_code package_type')
      .lean();

    // 3. Attendance & Lecture Watch Progress
    const watchProgressRecords = await WatchProgressModel.find({
      student_id: new Types.ObjectId(studentId)
    })
      .populate('lecture_id', 'lecture_title_ar lecture_title_en video_duration_sec')
      .sort({ last_watched_at: -1 })
      .lean();

    const totalLecturesWatched = watchProgressRecords.filter((r) => r.watch_percentage > 0).length;
    const completedLecturesCount = watchProgressRecords.filter((r) => r.is_completed).length;
    const totalWatchDurationSec = watchProgressRecords.reduce((sum, r) => sum + (r.accumulated_watch_sec || 0), 0);

    // 4. Graded Exams and Homework Submissions
    const submissions = await SubmissionModel.find({
      student_id: new Types.ObjectId(studentId),
      sync_queue_status: { $in: ['SYNCED_ONLINE', 'IN_PROGRESS'] }
    })
      .populate('unit_package_id', 'title_ar title_en')
      .populate({
        path: 'assessment_id',
        select: '+questions.correct_option_index +questions.youtube_solution_url',
        populate: { path: 'unit_package_id', select: 'title_ar title_en' }
      })
      .sort({ createdAt: -1 })
      .lean();

    const gradedAssessments = submissions.map((sub: any) => {
      const assessment = sub.assessment_id;
      const unitObj =
        (typeof assessment?.unit_package_id === 'object' && assessment.unit_package_id?.title_ar)
          ? assessment.unit_package_id
          : (typeof sub.unit_package_id === 'object' && sub.unit_package_id?.title_ar
              ? sub.unit_package_id
              : null);
      const resolvedUnitId = unitObj?._id?.toString() || null;
      const resolvedUnitTitleAr =
        unitObj?.title_ar || (assessment?.is_placement_test ? 'اختبار تحديد المستوى' : 'تقييم عام');
      const resolvedUnitTitleEn =
        unitObj?.title_en || (assessment?.is_placement_test ? 'Placement Assessment' : 'General Assessment');
      const totalPoints = assessment ? assessment.total_points : 0;
      const percentage = totalPoints > 0 ? Math.round((sub.final_total_score / totalPoints) * 100) : 0;
      const isPendingReview = sub.result_visibility === 'HIDDEN_PENDING_TEACHER';
      const isInProgress = sub.sync_queue_status === 'IN_PROGRESS';
      const isPublished = sub.result_visibility === 'PUBLISHED_TO_STUDENT_AND_PARENT';
      const status = isInProgress ? 'IN_PROGRESS' : (isPendingReview ? 'PENDING_REVIEW' : 'PUBLISHED');

      const questions: any[] = assessment?.questions || [];
      const questionMap = new Map(questions.map((q: any) => [q._id.toString(), q]));
      const mcqAnswersMap = new Map<string, any>(
        (sub.mcq_answers || []).map((ans: any) => [ans.question_id.toString(), ans])
      );

      const combinedMistakes: any[] = [];

      if (isPublished) {
        // 1. Check all MCQ questions for errors
        questions.forEach((q: any, idx: number) => {
          if (q.question_type === 'MCQ') {
            const studentAns: any = mcqAnswersMap.get(q._id.toString());
            const isCorrect = studentAns ? studentAns.is_correct : false;

            if (!isCorrect) {
              const selectedIdx = studentAns ? studentAns.selected_option_index : null;
              const selectedText = selectedIdx !== null && selectedIdx !== undefined && q.options[selectedIdx]
                ? q.options[selectedIdx]
                : 'لم تتم الإجابة';
              const correctText = q.correct_option_index !== undefined && q.options[q.correct_option_index]
                ? q.options[q.correct_option_index]
                : '';

              combinedMistakes.push({
                questionId: q._id.toString(),
                questionOrder: idx + 1,
                questionPromptText: q.question_text || `السؤال رقم ${idx + 1}`,
                studentTextAnswer: selectedText,
                correctAnswerText: correctText,
                errorNote: `إجابة الطالب: "${selectedText}" — الإجابة الصحيحة: "${correctText}"`,
                youtubeSolutionUrl: q.youtube_solution_url || null
              });
            }
          }
        });

        // 2. Add teacher's custom mistake cases (for essay or specific questions)
        (sub.custom_mistake_cases ?? []).forEach((m: any, mIdx: number) => {
          const q = m.question_id ? questionMap.get(m.question_id.toString()) : null;
          combinedMistakes.push({
            questionId: m.question_id ? m.question_id.toString() : null,
            questionOrder: q ? questions.findIndex((x: any) => x._id.toString() === m.question_id.toString()) + 1 : (questions.length + mIdx + 1),
            questionPromptText: q ? q.question_text : 'ملاحظة تصحيح المعلمة',
            studentTextAnswer: '',
            correctAnswerText: '',
            errorNote: m.error_note,
            youtubeSolutionUrl: m.youtube_solution_url || (q ? q.youtube_solution_url : null)
          });
        });
      }

      return {
        submissionId: sub._id.toString(),
        assessmentId: assessment ? assessment._id.toString() : null,
        unitId: resolvedUnitId,
        unitPackageId: resolvedUnitId,
        unitTitleAr: resolvedUnitTitleAr,
        unitTitleEn: resolvedUnitTitleEn,
        titleAr: assessment ? assessment.title_ar : 'تقييم دراسي',
        titleEn: assessment ? assessment.title_en : 'Assessment',
        assessmentType: assessment ? assessment.assessment_type : 'QUIZ',
        totalPoints,
        mcqAutoScore: sub.mcq_auto_score,
        essayManualScore: sub.essay_manual_score,
        finalTotalScore: sub.final_total_score,
        percentage,
        status,
        isPendingReview,
        isInProgress,
        teacherFeedbackNotes: sub.teacher_feedback_notes ?? null,
        customMistakeCases: combinedMistakes,
        mistakeCases: combinedMistakes,
        submittedAt: sub.client_submitted_at ?? sub.createdAt,
        gradedAt: sub.graded_at
      };
    });

    const activeSubscriptions = await Promise.all(
      subscriptions.map(async (s: any) => {
        const uId = (typeof s.unit_package_id === 'object' && s.unit_package_id !== null && s.unit_package_id._id)
          ? s.unit_package_id._id
          : s.unit_package_id;

        let unitPackageObj = (typeof s.unit_package_id === 'object' && s.unit_package_id !== null && s.unit_package_id.title_ar)
          ? s.unit_package_id
          : null;

        if (!unitPackageObj && uId) {
          unitPackageObj = await UnitPackageModel.findById(uId).lean();
        }

        let totalLectures = 0;
        let completedLectures = 0;
        let unitWatchPercentage = 0;
        let lecturesList: any[] = [];

        if (uId) {
          const lectures = await LectureMaterialModel.find({
            unit_package_id: uId,
            is_published: true
          })
            .sort({ order_index: 1 })
            .select('lecture_title_ar lecture_title_en video_duration_sec order_index is_free_trial')
            .lean();

          totalLectures = lectures.length;
          const lectureIds = lectures.map((l) => l._id.toString());

          const progresses = watchProgressRecords.filter((w: any) =>
            lectureIds.includes(w.lecture_id?._id?.toString() || w.lecture_id?.toString())
          );

          completedLectures = progresses.filter((p: any) => p.is_completed).length;
          unitWatchPercentage = totalLectures > 0 ? Math.round((completedLectures / totalLectures) * 100) : 0;

          lecturesList = lectures.map((l: any) => {
            const prog = progresses.find((p: any) =>
              (p.lecture_id?._id?.toString() || p.lecture_id?.toString()) === l._id.toString()
            );
            return {
              lectureId: l._id.toString(),
              order: l.order_index,
              titleAr: l.lecture_title_ar,
              titleEn: l.lecture_title_en,
              durationMinutes: l.video_duration_sec ? Math.max(1, Math.round(l.video_duration_sec / 60)) : 5,
              video_duration_sec: l.video_duration_sec || 105,
              isCompleted: prog?.is_completed || false,
              watchPercentage: prog?.watch_percentage || 0
            };
          });
        }

        return {
          subscriptionId: s._id.toString(),
          unitPackageId: uId ? uId.toString() : null,
          unitTitleAr: unitPackageObj ? unitPackageObj.title_ar : (s.title_ar || 'الوحدة الدراسية'),
          unitTitleEn: unitPackageObj ? unitPackageObj.title_en : (s.title_en || ''),
          unitCode: unitPackageObj ? unitPackageObj.unit_code : '',
          expiresAt: s.expires_at,
          daysRemaining: Math.max(0, Math.ceil((new Date(s.expires_at).getTime() - Date.now()) / (1000 * 60 * 60 * 24))),
          watchPercentage: unitWatchPercentage,
          completedLectures,
          totalLectures,
          lectures: lecturesList
        };
      })
    );

    return {
      student: {
        studentId: student._id.toString(),
        fullName: student.full_name,
        studentCode: student.student_code,
        curriculum: student.curriculum,
        gradeLevel: student.grade_level,
        academicTerm: student.academic_term,
        avatarUrl: student.avatar_url,
        totalXp: student.total_xp,
        badgeLevel: GamificationService.calculateBadgeLevel(student.total_xp),
        lastSeenAt,
        isOnline
      },
      presence,
      activeSubscriptions,
      attendanceMetrics: {
        totalLecturesWatched,
        completedLecturesCount,
        totalWatchDurationSec,
        overallWatchPercentage: totalLecturesWatched > 0 ? Math.round((completedLecturesCount / totalLecturesWatched) * 100) : 0
      },
      gradedAssessments,
      submissions: gradedAssessments
    };
  }
}
