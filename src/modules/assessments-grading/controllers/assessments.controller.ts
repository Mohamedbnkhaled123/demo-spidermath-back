import { Request, Response, NextFunction } from 'express';
import { AssessmentsService } from '../services/assessments.service';
import { AiQuestionExtractionService } from '../services/ai-question-extraction.service';
import { CloudinarySignedUploadAdapter, UploadTargetType } from '../adapters/cloudinary-signed-upload.adapter';
import { createAssessmentDtoSchema, updateExtractionSourcePayloadSchema } from '../dto/assessment-create.dto';
import { updateAssessmentDtoSchema } from '../dto/assessment-update.dto';
import { submissionSyncDtoSchema } from '../dto/submission-sync.dto';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { ROLES } from '../../../common/constants/roles.constant';

export class AssessmentsController {
  constructor(
    private assessmentsService: AssessmentsService,
    private aiExtractionService: AiQuestionExtractionService = new AiQuestionExtractionService()
  ) {}

  /**
   * Issues signed Cloudinary parameters for direct client-to-CDN upload
   * GET /api/v1/assessments/upload-signature?target=question|homework|extraction_pdf|extraction_image
   */
  getUploadSignature = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const target = req.query.target as UploadTargetType;
      const allowedTargets: UploadTargetType[] = [
        'question',
        'homework',
        'extraction_pdf',
        'extraction_image'
      ];
      if (!target || !allowedTargets.includes(target)) {
        throw new AppError(
          'Query param "target" must be one of "question", "homework", "extraction_pdf", or "extraction_image"',
          400,
          ERROR_CODES.BAD_REQUEST_400
        );
      }

      const signatureData = CloudinarySignedUploadAdapter.generateSignature(target, req.user!.role);
      res.status(200).json({
        success: true,
        data: signatureData
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Issues a short-lived signed Cloudinary API download URL for an extraction source raw file,
   * or streams the signed raw bytes directly when stream=1 (CORS-safe fallback for SUPER_ADMIN).
   * GET /api/v1/assessments/extraction-source-download?publicId=...(&stream=1)
   */
  getExtractionSourceDownloadUrl = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const publicId = String(req.query.publicId || '').trim();
      if (!publicId) {
        throw new AppError(
          'Query param "publicId" is required',
          400,
          ERROR_CODES.BAD_REQUEST_400
        );
      }

      const shouldStream =
        req.query.stream === '1' ||
        req.query.stream === 'true';

      if (shouldStream) {
        const buffer = await CloudinarySignedUploadAdapter.fetchSignedRawAssetBuffer(publicId);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.status(200).send(buffer);
        return;
      }

      const downloadUrl = CloudinarySignedUploadAdapter.generateRawDownloadUrl(publicId);
      res.status(200).json({
        success: true,
        data: { downloadUrl }
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Syncs lightweight extraction source metadata (Cloudinary URL + page state) for cross-device continuity
   * PATCH /api/v1/admin/assessments/:id/extraction-source
   */
  updateExtractionSource = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsedSource = updateExtractionSourcePayloadSchema.parse(req.body || {});
      const result = await this.assessmentsService.updateExtractionSource(
        req.params.id as string,
        parsedSource
      );
      res.status(200).json({
        success: true,
        data: result
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Creates a new assessment in Admin Studio
   * POST /api/v1/admin/assessments
   */
  createAssessment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = createAssessmentDtoSchema.parse(req.body);
      const assessment = await this.assessmentsService.createAssessment(req.user!.sub, dto);
      res.status(201).json({
        success: true,
        data: assessment
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Updates an assessment with safe mid-exam editing & auto-regrade
   * PATCH /api/v1/admin/assessments/:id
   */
  updateAssessment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = updateAssessmentDtoSchema.parse(req.body);
      const assessment = await this.assessmentsService.updateAssessment(
        req.user!.sub,
        req.params.id as string,
        dto
      );
      res.status(200).json({
        success: true,
        data: assessment
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Starts an assessment attempt, pre-caches sanitized questions
   * POST /api/v1/assessments/:id/start-and-cache
   */
  startAndCacheAssessment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const clientStartedAt = req.body.client_started_at;
      const result = await this.assessmentsService.startAndCacheAssessment(
        req.user!.sub,
        req.user!.role,
        req.params.id as string,
        clientStartedAt
      );
      res.status(200).json({
        success: true,
        data: result
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Saves in-progress draft answers cleanly before timer expiry
   * PATCH /api/v1/assessments/:id/save-draft
   */
  saveDraftAnswers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.assessmentsService.saveDraftAnswers(
        req.user!.sub,
        req.params.id as string,
        req.body || {}
      );
      res.status(200).json({
        success: true,
        data: result
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Syncs and grades an assessment submission (500-Concurrent Request Shield)
   * POST /api/v1/assessments/:id/sync-submission
   */
  syncSubmission = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = submissionSyncDtoSchema.parse(req.body);
      const result = await this.assessmentsService.syncSubmission(
        req.user!.sub,
        req.params.id as string,
        dto
      );
      res.status(200).json({
        success: true,
        data: result
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Deletes an assessment in Admin Studio
   * DELETE /api/v1/admin/assessments/:id
   */
  deleteAssessment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await this.assessmentsService.deleteAssessment(req.params.id as string);
      res.status(200).json({
        success: true,
        message: 'Assessment deleted successfully'
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Toggles an assessment free status
   * PATCH /api/v1/assessments/:id/toggle-free or /api/v1/admin/assessments/:id/toggle-free
   */
  toggleAssessmentFree = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const assessment = await this.assessmentsService.toggleAssessmentFree(req.params.id as string);
      res.status(200).json({
        success: true,
        data: assessment,
        message: assessment.is_free ? 'تم تفعيل إتاحة الكويز مجاناً لجميع الطلاب' : 'تم قفل الكويز ليكون خاصاً بالطلاب المشتركين فقط'
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Lists assessments with optional filters
   * GET /api/v1/assessments
   */
  getAssessments = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const isSuperAdmin = req.user?.role === ROLES.SUPER_ADMIN;
      const assessments = await this.assessmentsService.getAssessments(
        {
          unitPackageId: (req.query.unitPackageId || req.query.unit_package_id) as string,
          lectureId: (req.query.lectureId || req.query.lecture_id) as string,
          curriculum: req.query.curriculum as string,
          gradeLevel: (req.query.gradeLevel || req.query.grade_level) as string,
          academicTerm: (req.query.academicTerm || req.query.academic_term || req.query.term) as string,
          isPublished: req.query.isPublished ? req.query.isPublished === 'true' : undefined,
          studentId: req.user?.sub
        },
        isSuperAdmin
      );
      res.status(200).json({
        success: true,
        data: assessments
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Gets a single assessment by ID
   * GET /api/v1/assessments/:id
   */
  getAssessmentById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const isSuperAdmin = req.user?.role === ROLES.SUPER_ADMIN;
      const assessment = await this.assessmentsService.getAssessmentById(
        req.params.id as string,
        isSuperAdmin,
        req.user?.sub
      );
      res.status(200).json({
        success: true,
        data: assessment
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Retrieves full submission feedback for student or parent
   * GET /api/v1/assessments/submissions/:id/feedback
   */
  getSubmissionFeedback = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const feedback = await this.assessmentsService.getSubmissionFeedback(
        req.user!.sub,
        req.user!.role,
        req.params.id as string
      );
      res.status(200).json({
        success: true,
        data: feedback
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Retrieves all submissions for the logged in student
   * GET /api/v1/assessments/my-submissions
   */
  getMySubmissions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const submissions = await this.assessmentsService.getMySubmissions(req.user!.sub);
      res.status(200).json({
        success: true,
        data: submissions
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Extracts math questions with LaTeX & bounding boxes from an uploaded page image using AI Vision
   * POST /api/v1/assessments/ai-extract-questions
   */
  aiExtractQuestions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const headerKey = req.header('x-gemini-api-key')?.trim();
      const payload = {
        ...req.body,
        ...(headerKey && !req.body.apiKey ? { apiKey: headerKey } : {})
      };
      const questions = await this.aiExtractionService.extractQuestions(payload);
      res.status(200).json({
        success: true,
        data: {
          questions,
          count: questions.length
        }
      });
    } catch (error: any) {
      if (error instanceof AppError) {
        return next(error);
      }
      const message = error?.message || 'Failed to process AI question extraction';
      return next(
        new AppError(
          `AI Question Extraction Error: ${message}`,
          400,
          ERROR_CODES.BAD_REQUEST_400
        )
      );
    }
  };
}

