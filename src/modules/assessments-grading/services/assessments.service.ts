import { IAssessmentDocument, IExtractionSource } from '../../../models/assessment.model';
import { UserRole } from '../../../common/constants/roles.constant';
import { CreateAssessmentDto } from '../dto/assessment-create.dto';
import { UpdateAssessmentDto } from '../dto/assessment-update.dto';
import { SubmissionSyncDto } from '../dto/submission-sync.dto';
import {
  IStartAssessmentResponse,
  ISyncSubmissionResponse,
  resolveSafeEnglishTitle,
  resolveExpiredSubmissionUpdate,
  mapStudentSubmissionSummary
} from './assessment-submission.helpers';
import { assessmentAdminCrudService } from './assessment-admin-crud.service';
import { assessmentAttemptSyncService } from './assessment-attempt-sync.service';
import { assessmentFeedbackQueryService } from './assessment-feedback-query.service';

export type { IStartAssessmentResponse, ISyncSubmissionResponse };
export {
  resolveSafeEnglishTitle,
  resolveExpiredSubmissionUpdate,
  mapStudentSubmissionSummary
};

export class AssessmentsService {
  async createAssessment(_adminId: string, dto: CreateAssessmentDto): Promise<IAssessmentDocument> {
    return assessmentAdminCrudService.createAssessment(_adminId, dto);
  }

  async updateExtractionSource(
    assessmentId: string,
    extractionSource: IExtractionSource | null
  ): Promise<{ id: string; extraction_source: IExtractionSource | null }> {
    return assessmentAdminCrudService.updateExtractionSource(assessmentId, extractionSource);
  }

  async updateAssessment(
    _adminId: string,
    assessmentId: string,
    dto: UpdateAssessmentDto
  ): Promise<IAssessmentDocument> {
    return assessmentAdminCrudService.updateAssessment(_adminId, assessmentId, dto);
  }

  async deleteAssessment(assessmentId: string): Promise<void> {
    return assessmentAdminCrudService.deleteAssessment(assessmentId);
  }

  async toggleAssessmentFree(assessmentId: string): Promise<IAssessmentDocument> {
    return assessmentAdminCrudService.toggleAssessmentFree(assessmentId);
  }

  async startAndCacheAssessment(
    studentId: string,
    userRole: UserRole,
    assessmentId: string,
    clientStartedAt?: string
  ): Promise<IStartAssessmentResponse> {
    return assessmentAttemptSyncService.startAndCacheAssessment(
      studentId,
      userRole,
      assessmentId,
      clientStartedAt
    );
  }

  async saveDraftAnswers(
    studentId: string,
    assessmentId: string,
    payload: {
      idempotency_key?: string;
      mcq_answers?: Array<{ question_id: string; selected_option_index: number }>;
      text_answers?: Array<{ question_id: string; text_answer: string }>;
      uploaded_solution_imgs?: Array<{
        question_id?: string;
        image_url: string;
        size_kb?: number;
        rotation_deg?: number;
      }>;
      elapsed_time_sec?: number;
    }
  ): Promise<{ saved: boolean; submissionId?: string }> {
    return assessmentAttemptSyncService.saveDraftAnswers(studentId, assessmentId, payload);
  }

  async syncSubmission(
    studentId: string,
    assessmentId: string,
    dto: SubmissionSyncDto
  ): Promise<ISyncSubmissionResponse> {
    return assessmentAttemptSyncService.syncSubmission(studentId, assessmentId, dto);
  }

  async getAssessments(
    query: {
      unitPackageId?: string;
      lectureId?: string;
      curriculum?: string;
      gradeLevel?: string;
      academicTerm?: string;
      isPublished?: boolean;
      studentId?: string;
    },
    isSuperAdmin = false
  ): Promise<Partial<IAssessmentDocument>[]> {
    return assessmentFeedbackQueryService.getAssessments(query, isSuperAdmin);
  }

  async getAssessmentById(id: string, isSuperAdmin = false, studentId?: string): Promise<any> {
    return assessmentFeedbackQueryService.getAssessmentById(id, isSuperAdmin, studentId);
  }

  async getSubmissionFeedback(userId: string, userRole: string, id: string) {
    return assessmentFeedbackQueryService.getSubmissionFeedback(userId, userRole, id);
  }

  async getMySubmissions(studentId: string) {
    return assessmentFeedbackQueryService.getMySubmissions(studentId);
  }
}
