import { Request, Response, NextFunction } from 'express';
import { createSuccessResponse } from '../../common/interfaces/api-response.interface';
import { formatArabicStudentStage } from '../../common/constants/curriculum-hierarchy.constant';
import { testimonialsService } from './testimonials.service';

export { formatArabicStudentStage };

export class TestimonialsController {
  /**
   * GET /api/v1/public/testimonials
   * Publicly returns only approved testimonials.
   */
  public async getApprovedTestimonials(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await testimonialsService.getApprovedTestimonials();
      res.status(200).json(createSuccessResponse(data));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/public/testimonials
   * Allows authenticated STUDENT or PARENT to submit a testimonial.
   */
  public async submitTestimonial(req: any, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await testimonialsService.submitTestimonial(req.user, req.body);
      res.status(201).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/testimonials
   * Admin dashboard: returns all testimonials (pending and approved).
   */
  public async getAllTestimonialsAdmin(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await testimonialsService.getAllTestimonialsAdmin();
      res.status(200).json(createSuccessResponse(data));
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/testimonials/:id
   * Admin dashboard: approve, edit text, or set student's grade/score.
   */
  public async updateTestimonialAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await testimonialsService.updateTestimonialAdmin(req.params.id, req.body);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/admin/testimonials/:id
   * Admin dashboard: delete testimonial.
   */
  public async deleteTestimonialAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await testimonialsService.deleteTestimonialAdmin(req.params.id);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }
}

export const testimonialsController = new TestimonialsController();
