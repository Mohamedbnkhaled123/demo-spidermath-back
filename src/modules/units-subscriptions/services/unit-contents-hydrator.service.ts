import { Types } from 'mongoose';
import { UnitPackageModel } from '../../../models/unit-package.model';
import { LectureMaterialModel } from '../../../models/lecture-material.model';
import { AssessmentModel } from '../../../models/assessment.model';
import { SubmissionModel } from '../../../models/submission.model';
import { SubscriptionModel } from '../../../models/subscription.model';
import { WatchProgressModel } from '../../../models/watch-progress.model';
import { UserModel } from '../../../models/user.model';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { isAcademicTrackCompatible } from '../../../common/constants/curriculum-hierarchy.constant';
import {
  ADMIN_FULL_ASSESSMENT_PROJECTION,
  STUDENT_SAFE_ASSESSMENT_PROJECTION
} from '../../assessments-grading/services/assessment-submission.helpers';

interface IUnitAccessState {
  isSubscribed: boolean;
  accessScope: 'FULL' | 'ASSESSMENTS_ONLY' | null;
  subscriptionExpiresAt: string | null;
  isExpired: boolean;
}

export class UnitContentsHydratorService {
  /**
   * Retrieves the curriculum contents (ordered lectures & sanitized assessments) inside a UnitPackage.
   */
  public async getUnitCurriculumContents(unitId: string, studentId?: string, isSuperAdmin?: boolean) {
    if (!Types.ObjectId.isValid(unitId)) {
      throw new AppError('Invalid unitId format', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const unit = await UnitPackageModel.findById(unitId).lean();
    if (!unit) {
      throw new AppError('Unit package not found', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    const accessState = await this.resolveUnitAccessState(unitId, studentId, isSuperAdmin);

    await this.assertStudentUnitVisibility(unit, unitId, studentId, accessState.isSubscribed);

    const hasFullAccess =
      Boolean(isSuperAdmin) ||
      (accessState.isSubscribed && accessState.accessScope !== 'ASSESSMENTS_ONLY');

    const assessments = await this.loadUnitAssessments(unitId, isSuperAdmin);
    const hydratedLectures = await this.hydrateUnitLectures({
      unitId,
      studentId,
      isSuperAdmin,
      hasFullAccess,
      isSubscribed: accessState.isSubscribed,
      accessScope: accessState.accessScope,
      assessments
    });

    const hydratedAssessments = await this.hydrateUnitAssessments(
      assessments,
      studentId,
      accessState.isSubscribed
    );

    return {
      unit,
      isSubscribed: accessState.isSubscribed,
      accessScope: accessState.accessScope,
      subscriptionExpiresAt: accessState.subscriptionExpiresAt,
      isExpired: accessState.isExpired,
      lecturesCount: hydratedLectures.length,
      assessmentsCount: assessments.length,
      lectures: hydratedLectures,
      assessments: hydratedAssessments
    };
  }

  private async resolveUnitAccessState(
    unitId: string,
    studentId?: string,
    isSuperAdmin?: boolean
  ): Promise<IUnitAccessState> {
    let isSubscribed = !!isSuperAdmin;
    let accessScope: 'FULL' | 'ASSESSMENTS_ONLY' | null = isSuperAdmin ? 'FULL' : null;
    let subscriptionExpiresAt: string | null = null;
    let isExpired = false;

    if (!isSubscribed && studentId && Types.ObjectId.isValid(studentId)) {
      const latestSub = await SubscriptionModel.findOne({
        student_id: studentId,
        unit_package_id: unitId
      })
        .sort({ createdAt: -1 })
        .lean();

      if (latestSub) {
        subscriptionExpiresAt = latestSub.expires_at
          ? new Date(latestSub.expires_at).toISOString()
          : null;
        if (
          latestSub.subscription_status === 'ACTIVE' &&
          (!latestSub.expires_at || new Date(latestSub.expires_at) > new Date())
        ) {
          isSubscribed = true;
          accessScope = (latestSub as any).access_scope || 'FULL';
          isExpired = false;
        } else {
          isSubscribed = false;
          isExpired = true;
        }
      }
    }

    return { isSubscribed, accessScope, subscriptionExpiresAt, isExpired };
  }

  private async assertStudentUnitVisibility(
    unit: any,
    unitId: string,
    studentId: string | undefined,
    isSubscribed: boolean
  ): Promise<void> {
    if (isSubscribed || !studentId || !Types.ObjectId.isValid(studentId)) {
      return;
    }

    const student = await UserModel.findById(studentId).select('grade_level curriculum');
    if (!student || !student.grade_level || !unit.grade_level) {
      return;
    }

    if (
      !isAcademicTrackCompatible(
        student.curriculum,
        student.grade_level,
        unit.curriculum,
        unit.grade_level
      )
    ) {
      // Allow registered students to preview units that offer free trial lectures
      const hasFreeLectures = await LectureMaterialModel.exists({
        unit_package_id: unitId,
        is_published: true,
        $or: [{ is_free: true }, { is_free_trial: true }]
      });
      if (!hasFreeLectures) {
        throw new AppError(
          'عذراً، هذه الوحدة التعليمية مخصصة لصف دراسي آخر فقط.',
          403,
          ERROR_CODES.FORBIDDEN_403
        );
      }
    }
  }

  private async loadUnitAssessments(unitId: string, isSuperAdmin?: boolean): Promise<any[]> {
    const assessmentsFilter: Record<string, any> = { unit_package_id: unitId };
    if (!isSuperAdmin) {
      assessmentsFilter.is_published = true;
      assessmentsFilter['questions.0'] = { $exists: true };
    }

    const assessmentQuery = AssessmentModel.find(assessmentsFilter).sort({ createdAt: 1 });
    if (isSuperAdmin) {
      assessmentQuery.select(ADMIN_FULL_ASSESSMENT_PROJECTION);
    } else {
      assessmentQuery.select(STUDENT_SAFE_ASSESSMENT_PROJECTION);
    }

    return assessmentQuery.lean();
  }

  private async hydrateUnitLectures(params: {
    unitId: string;
    studentId?: string;
    isSuperAdmin?: boolean;
    hasFullAccess: boolean;
    isSubscribed: boolean;
    accessScope: 'FULL' | 'ASSESSMENTS_ONLY' | null;
    assessments: any[];
  }) {
    const {
      unitId,
      studentId,
      isSuperAdmin,
      hasFullAccess,
      isSubscribed,
      accessScope,
      assessments
    } = params;

    const lectureFilter: Record<string, any> = { unit_package_id: unitId };
    if (!isSuperAdmin) {
      lectureFilter.is_published = true;
    }

    const lectures = await LectureMaterialModel.find(lectureFilter)
      .sort({ order_index: 1, createdAt: 1 })
      .select(
        hasFullAccess
          ? '-youtube_encrypted_id'
          : '-youtube_encrypted_id -youtube_url -youtube_video_id'
      )
      .lean();

    const freeTrialLectureMap = new Map<string, any>();
    if (!hasFullAccess) {
      const trialIds = lectures.filter((l) => l.is_free || l.is_free_trial).map((l) => l._id);
      if (trialIds.length > 0) {
        const trialLecs = await LectureMaterialModel.find({ _id: { $in: trialIds } })
          .select('youtube_video_id youtube_url google_drive_pdf_id pdf_materials is_print_allowed')
          .lean();
        trialLecs.forEach((t) => freeTrialLectureMap.set(t._id.toString(), t));
      }
    }

    const progressMap = new Map<string, any>();
    if (studentId && Types.ObjectId.isValid(studentId)) {
      const progresses = await WatchProgressModel.find({
        student_id: studentId,
        unit_package_id: unitId
      }).lean();

      progresses.forEach((p) => {
        progressMap.set(p.lecture_id.toString(), {
          isCompleted: p.is_completed,
          watchPercentage: p.watch_percentage,
          lastPlaybackPositionSec: p.last_playback_position_sec
        });
      });
    }

    return lectures.map((lec: any) => {
      const prog = progressMap.get(lec._id.toString());
      const isLectureAllowed =
        (isSubscribed && accessScope !== 'ASSESSMENTS_ONLY') ||
        !!lec.is_free ||
        !!lec.is_free_trial;
      const trialData = freeTrialLectureMap.get(lec._id.toString());
      const linkedAssessment = assessments.find(
        (a: any) =>
          (a.lecture_id && (a.lecture_id._id || a.lecture_id).toString() === lec._id.toString()) ||
          (a.lectureId && a.lectureId.toString() === lec._id.toString())
      );
      const linkedAssessmentId = linkedAssessment
        ? (linkedAssessment._id || linkedAssessment.id).toString()
        : null;

      if (!isLectureAllowed) {
        const {
          youtube_video_id,
          youtube_url,
          google_drive_pdf_id,
          pdf_materials,
          youtube_encrypted_id,
          ...safeLec
        } = lec;

        return {
          ...safeLec,
          isCompleted: prog?.isCompleted || false,
          watchPercentage: prog?.watchPercentage || 0,
          lastPlaybackPositionSec: prog?.lastPlaybackPositionSec || 0,
          isAccessible: false,
          is_free_trial: false,
          youtube_video_id: '',
          youtube_url: '',
          google_drive_pdf_id: '',
          pdf_materials: [],
          is_print_allowed: false,
          hasAssessment: !!linkedAssessmentId,
          linked_assessment_id: linkedAssessmentId
        };
      }

      const effectivePdfMaterials = trialData
        ? trialData.pdf_materials || []
        : lec.pdf_materials || [];
      const primaryPdf =
        effectivePdfMaterials && effectivePdfMaterials.length > 0
          ? effectivePdfMaterials[0]
          : null;
      const effectiveVideoId = trialData
        ? trialData.youtube_video_id || ''
        : lec.youtube_video_id || '';
      const effectiveYoutubeUrl = trialData
        ? trialData.youtube_url || ''
        : lec.youtube_url || '';
      const effectiveGoogleDrivePdfId = primaryPdf
        ? primaryPdf.storage_file_id || primaryPdf._id?.toString() || ''
        : (trialData ? trialData.google_drive_pdf_id : lec.google_drive_pdf_id) || '';
      const effectivePrintAllowed = primaryPdf
        ? !!primaryPdf.is_print_allowed
        : lec.is_print_allowed !== undefined
          ? !!lec.is_print_allowed
          : false;

      return {
        ...lec,
        isCompleted: prog?.isCompleted || false,
        watchPercentage: prog?.watchPercentage || 0,
        lastPlaybackPositionSec: prog?.lastPlaybackPositionSec || 0,
        isAccessible: true,
        youtube_video_id: effectiveVideoId,
        youtube_url: effectiveYoutubeUrl,
        google_drive_pdf_id: effectiveGoogleDrivePdfId,
        pdf_materials: effectivePdfMaterials,
        is_print_allowed: effectivePrintAllowed,
        hasAssessment: !!linkedAssessmentId,
        linked_assessment_id: linkedAssessmentId
      };
    });
  }

  private async hydrateUnitAssessments(
    assessments: any[],
    studentId: string | undefined,
    isSubscribed: boolean
  ) {
    const submissionsByAssessment = new Map<string, any[]>();
    if (studentId && Types.ObjectId.isValid(studentId) && assessments.length > 0) {
      const assessmentIds = assessments.map((a) => a._id);
      const studentSubmissions = await SubmissionModel.find({
        student_id: new Types.ObjectId(studentId),
        assessment_id: { $in: assessmentIds }
      })
        .sort({ attempt_number: -1, createdAt: -1 })
        .lean();

      studentSubmissions.forEach((sub: any) => {
        const key = sub.assessment_id.toString();
        const list = submissionsByAssessment.get(key) || [];
        list.push(sub);
        submissionsByAssessment.set(key, list);
      });
    }

    const assessmentIdsForCount = assessments.map((a) => a._id);
    const totalSubmissionsCountMap = new Map<string, number>();
    if (assessmentIdsForCount.length > 0) {
      const allCounts = await SubmissionModel.aggregate([
        { $match: { assessment_id: { $in: assessmentIdsForCount } } },
        { $group: { _id: '$assessment_id', count: { $sum: 1 } } }
      ]);
      allCounts.forEach((c: any) => totalSubmissionsCountMap.set(c._id.toString(), c.count));
    }

    const now = new Date();

    return assessments.map((ass) => {
      const totalSubsCount = totalSubmissionsCountMap.get(ass._id.toString()) || 0;
      const subs = submissionsByAssessment.get(ass._id.toString()) || [];
      const completedAttemptsCount = subs.filter(
        (s: any) => s.sync_queue_status === 'SYNCED_ONLINE'
      ).length;
      const inProgressSub = subs.find((s: any) => s.sync_queue_status === 'IN_PROGRESS');
      const latestSub = subs[0] || null;

      let timeWindowState: 'UPCOMING' | 'EXPIRED' | 'OPEN' = 'OPEN';
      if (ass.available_from && now < new Date(ass.available_from)) {
        timeWindowState = 'UPCOMING';
      } else if (ass.available_until && now > new Date(ass.available_until)) {
        timeWindowState = 'EXPIRED';
      }

      return {
        ...ass,
        submissions_count: totalSubsCount,
        isAccessible: isSubscribed || !!ass.is_free || !!ass.is_placement_test,
        studentAttemptStatus: {
          completedAttemptsCount,
          inProgressSubmissionId: inProgressSub ? inProgressSub._id.toString() : null,
          latestSubmissionId: latestSub ? latestSub._id.toString() : null,
          resultVisibility: latestSub ? latestSub.result_visibility : null,
          finalTotalScore:
            latestSub && latestSub.result_visibility === 'PUBLISHED_TO_STUDENT_AND_PARENT'
              ? latestSub.final_total_score
              : null,
          timeWindowState
        }
      };
    });
  }
}

export const unitContentsHydratorService = new UnitContentsHydratorService();
