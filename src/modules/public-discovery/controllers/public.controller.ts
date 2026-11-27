import { Request, Response, NextFunction } from 'express';
import { curriculumTreeService } from '../services/curriculum-tree.service';
import { cmsService } from '../../admin-cms/services/cms.service';
import { placementService } from '../../leads-placement/services/placement.service';
import { sitemapService } from '../services/sitemap.service';
import { publicDiscoveryService } from '../services/public-discovery.service';
import { createSuccessResponse } from '../../../common/interfaces/api-response.interface';
import { PlacementQueryDto } from '../../leads-placement/dto/placement-query.dto';
import { CloudinarySignedUploadAdapter } from '../../assessments-grading/adapters/cloudinary-signed-upload.adapter';

export class PublicController {
  /**
   * GET /api/v1/public/curriculum-tree
   */
  public async getCurriculumTree(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const tree = await curriculumTreeService.getDynamicCurriculumTree();
      res.status(200).json(createSuccessResponse(tree));
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/public/landing-data
   */
  public async getLandingData(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const landingData = await cmsService.getPublicLandingData();
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600');
      const rawUpdatedAt = (landingData as unknown as { updatedAt?: string | Date })?.updatedAt;
      const parsedDate = rawUpdatedAt ? new Date(rawUpdatedAt) : null;
      const stableTimestamp =
        parsedDate && !Number.isNaN(parsedDate.getTime())
          ? parsedDate.toISOString()
          : '2026-01-01T00:00:00.000Z';
      res.status(200).json(createSuccessResponse(landingData, { timestamp: stableTimestamp }));
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/public/placement-test/upload-signature
   */
  public async getPlacementUploadSignature(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const signatureData = CloudinarySignedUploadAdapter.generatePlacementHomeworkSignature();
      res.status(200).json(createSuccessResponse(signatureData));
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/public/placement-test
   */
  public async getPlacementTest(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = req.query as unknown as PlacementQueryDto;
      const testData = await placementService.getSanitizedPlacementQuestions(query);
      res.status(200).json(createSuccessResponse(testData));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/public/placement-test/submit-anonymous
   */
  public async submitPlacementTest(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await placementService.submitAnonymousPlacement(req.body, req.user);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/public/placement-test/:attemptId/claim
   */
  public async claimPlacementTest(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const attemptId = req.params.attemptId!;
      const studentId = req.user!.sub;
      const studentCode = req.user!.studentCode;
      const result = await placementService.claimPlacementAttemptForUser(
        attemptId,
        studentId,
        studentCode
      );
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/public/placement-test/:attemptId/unlock
   */
  public async unlockPlacementTest(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const attemptId = req.params.attemptId!;
      const report = await placementService.unlockPlacementAttempt(attemptId, req.body);
      res.status(200).json(createSuccessResponse(report));
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /sitemap.xml
   */
  public async getSitemapXml(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const xml = await sitemapService.generateSitemapXml();
      res.header('Content-Type', 'application/xml');
      res.status(200).send(xml);
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/public/placement-test/my-attempt
   */
  public async getMyPlacementAttempt(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const attempt = await publicDiscoveryService.getMyPlacementAttempt(
        req.user?.sub,
        req.user?.studentCode
      );
      res.status(200).json(createSuccessResponse(attempt));
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/public/grade-quizzes
   */
  public async getGradeQuizzes(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await publicDiscoveryService.getGradeQuizzes({
        curriculum: req.query.curriculum as string | undefined,
        gradeLevel: (req.query.gradeLevel || req.query.grade_level) as string | undefined,
        term: (req.query.term || req.query.academic_term) as string | undefined
      });
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }
}

export const publicController = new PublicController();
