import mongoose, { Types } from 'mongoose';
import { SubmissionModel } from '../../../models/submission.model';
import { AssessmentModel, IAssessmentDocument } from '../../../models/assessment.model';
import { UserModel, IUserDocument } from '../../../models/user.model';
import { ROLES } from '../../../common/constants/roles.constant';
import { INTL_DIVISION_GRADES } from '../../../common/constants/default-curricula-tracks.constant';
import { resolveExpiredSubmissionUpdate } from './assessments.service';

export interface IPendingSubmissionsQuery {
  assessmentId?: string;
  page?: number;
  limit?: number;
}

export interface IAllSubmissionsQuery {
  assessmentId?: string;
  curriculum?: string;
  country?: string;
  intlDivision?: string;
  gradeLevel?: string;
  academicTerm?: string;
  status?: string; // 'ALL' | 'PENDING' | 'PUBLISHED' | 'IN_PROGRESS'
  search?: string;
  includeHidden?: boolean;
  page?: number;
  limit?: number;
}

export function expandCountryFilterVariants(raw: string): string[] {
  const code = raw.trim().toUpperCase();
  if (code === 'SA' || code === 'KSA') return ['SA', 'sa', 'KSA', 'Saudi Arabia', 'السعودية'];
  if (code === 'QA' || code === 'QAT') return ['QA', 'qa', 'QAT', 'Qatar', 'قطر'];
  if (code === 'AE' || code === 'UAE') return ['AE', 'ae', 'UAE', 'United Arab Emirates', 'الإمارات'];
  if (code === 'KW' || code === 'KWT') return ['KW', 'kw', 'KWT', 'Kuwait', 'الكويت'];
  if (code === 'EG') return ['EG', 'eg', 'Egypt', 'مصر'];
  return [raw.trim(), code];
}

export class GradingQueryService {
  /**
   * Lazily finalizes expired IN_PROGRESS attempts before reading admin stats/lists
   * so zombie attempts past their time limit transition accurately to PENDING or PUBLISHED.
   */
  public async finalizeExpiredInProgressSubmissions(): Promise<void> {
    if (mongoose.connection.readyState !== 1) {
      return;
    }
    try {
      const activeStubs = await SubmissionModel.find({
        sync_queue_status: 'IN_PROGRESS',
        server_started_at: { $exists: true }
      })
        .populate('assessment_id', 'time_limit_minutes has_essay_questions requires_teacher_review questions')
        .limit(200)
        .lean();

      if (!activeStubs || activeStubs.length === 0) return;

      const now = new Date();
      const updates: Promise<unknown>[] = [];
      for (const sub of activeStubs as any[]) {
        const expiredUpdate = resolveExpiredSubmissionUpdate(sub, sub.assessment_id, now);
        if (expiredUpdate) {
          updates.push(SubmissionModel.updateOne({ _id: sub._id }, { $set: expiredUpdate }));
        }
      }
      if (updates.length > 0) {
        await Promise.all(updates);
      }
    } catch {
      // Non-fatal: never block admin log loading
    }
  }

  /**
   * Lists all submissions with comprehensive filtering (GET /api/v1/admin/submissions).
   */
  public async getAllSubmissions(query: IAllSubmissionsQuery) {
    await this.finalizeExpiredInProgressSubmissions();

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(500, Math.max(1, Number(query.limit) || 200));
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {};
    if (!query.includeHidden) {
      filter.hidden_from_teacher = { $ne: true };
    }
    const andConditions: Record<string, unknown>[] = [];

    if (query.assessmentId) {
      filter.assessment_id = new Types.ObjectId(query.assessmentId);
    }

    if (query.status === 'PENDING') {
      filter.result_visibility = 'HIDDEN_PENDING_TEACHER';
      filter.sync_queue_status = 'SYNCED_ONLINE';
    } else if (query.status === 'PUBLISHED') {
      filter.result_visibility = 'PUBLISHED_TO_STUDENT_AND_PARENT';
      filter.sync_queue_status = 'SYNCED_ONLINE';
    } else if (query.status === 'IN_PROGRESS') {
      filter.sync_queue_status = 'IN_PROGRESS';
    }

    const cleanCountry = query.country && query.country !== 'ALL' ? query.country.trim() : '';
    const cleanSearch = query.search && query.search.trim() ? query.search.trim() : '';
    if (cleanCountry || cleanSearch) {
      const studentFilter: Record<string, unknown> = { role: ROLES.STUDENT };
      if (cleanCountry) {
        studentFilter.country = { $in: expandCountryFilterVariants(cleanCountry) };
      }
      if (cleanSearch) {
        studentFilter.$or = [
          { full_name: { $regex: cleanSearch, $options: 'i' } },
          { student_code: { $regex: cleanSearch, $options: 'i' } },
          { phone_number: { $regex: cleanSearch, $options: 'i' } },
          { phone: { $regex: cleanSearch, $options: 'i' } }
        ];
      }
      const matchingStudents = await UserModel.find(studentFilter).select('_id').lean();
      andConditions.push({ student_id: { $in: matchingStudents.map((s) => s._id) } });
    }

    const cleanCurriculum = query.curriculum && query.curriculum !== 'ALL' ? query.curriculum.trim() : '';
    const cleanDivision = query.intlDivision && query.intlDivision !== 'ALL' ? query.intlDivision.trim() : '';
    const cleanGrade = query.gradeLevel && query.gradeLevel !== 'ALL' ? query.gradeLevel.trim() : '';
    const cleanTerm = query.academicTerm && query.academicTerm !== 'ALL' ? query.academicTerm.trim() : '';

    if ((cleanCurriculum || cleanDivision || cleanGrade || cleanTerm) && !query.assessmentId) {
      const assessmentFilter: Record<string, unknown> = {};
      if (cleanCurriculum) {
        assessmentFilter.curriculum = cleanCurriculum;
      }
      if (cleanGrade) {
        assessmentFilter.grade_level = cleanGrade;
      } else if (cleanDivision && INTL_DIVISION_GRADES[cleanDivision]) {
        assessmentFilter.grade_level = { $in: INTL_DIVISION_GRADES[cleanDivision] };
      }
      if (cleanTerm) {
        assessmentFilter.academic_term = cleanTerm;
      }
      const matchingAsms = await AssessmentModel.find(assessmentFilter).select('_id').lean();
      andConditions.push({ assessment_id: { $in: matchingAsms.map((a) => a._id) } });
    }

    if (andConditions.length > 0) {
      filter.$and = andConditions;
    }

    const [submissions, total, totalPending, totalPublished, totalInProgress, hiddenCount] =
      await Promise.all([
        SubmissionModel.find(filter)
          .populate<{ student_id: IUserDocument }>(
            'student_id',
            'full_name student_code phone phone_number parent_phone curriculum grade_level academic_term country governorate email'
          )
          .populate<{ assessment_id: IAssessmentDocument }>(
            'assessment_id',
            'title_ar title_en total_points assessment_type curriculum grade_level academic_term questions has_essay_questions xp_reward'
          )
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        SubmissionModel.countDocuments(filter),
        SubmissionModel.countDocuments({
          result_visibility: 'HIDDEN_PENDING_TEACHER',
          sync_queue_status: 'SYNCED_ONLINE',
          hidden_from_teacher: { $ne: true }
        }),
        SubmissionModel.countDocuments({
          result_visibility: 'PUBLISHED_TO_STUDENT_AND_PARENT',
          sync_queue_status: 'SYNCED_ONLINE',
          hidden_from_teacher: { $ne: true }
        }),
        SubmissionModel.countDocuments({
          sync_queue_status: 'IN_PROGRESS',
          hidden_from_teacher: { $ne: true }
        }),
        SubmissionModel.countDocuments({ hidden_from_teacher: true })
      ]);

    return {
      submissions,
      stats: {
        totalSubmissions: total,
        pendingReviewCount: totalPending,
        publishedCount: totalPublished,
        inProgressCount: totalInProgress,
        hiddenCount
      },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    };
  }

  /**
   * Lists submissions pending manual teacher review (GET /api/v1/admin/submissions/pending-review).
   */
  public async getPendingSubmissions(query: IPendingSubmissionsQuery) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {
      result_visibility: 'HIDDEN_PENDING_TEACHER',
      sync_queue_status: 'SYNCED_ONLINE',
      hidden_from_teacher: { $ne: true }
    };

    if (query.assessmentId) {
      filter.assessment_id = new Types.ObjectId(query.assessmentId);
    }

    const [submissions, total] = await Promise.all([
      SubmissionModel.find(filter)
        .populate<{ student_id: IUserDocument }>(
          'student_id',
          'full_name student_code phone phone_number curriculum grade_level academic_term country'
        )
        .populate<{ assessment_id: IAssessmentDocument }>(
          'assessment_id',
          'title_ar title_en total_points assessment_type curriculum grade_level academic_term questions has_essay_questions xp_reward'
        )
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      SubmissionModel.countDocuments(filter)
    ]);

    return {
      submissions,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    };
  }
}

export const gradingQueryService = new GradingQueryService();
