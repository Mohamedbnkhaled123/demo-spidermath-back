import { Request, Response, NextFunction } from 'express';
import { createSuccessResponse } from '../../../common/interfaces/api-response.interface';
import { adminLecturesService } from '../services/admin-lectures.service';

export class AdminLecturesController {
  /**
   * POST /api/v1/admin/lectures
   * Create a new lecture inside a Unit Package
   */
  public async createLecture(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const lecture = await adminLecturesService.createLecture(req.body);
      res.status(201).json(createSuccessResponse(lecture));
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/lectures/:id
   * Update lecture metadata
   */
  public async updateLecture(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const lecture = await adminLecturesService.updateLecture(req.params.id, req.body);
      res.status(200).json(createSuccessResponse(lecture));
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/admin/lectures/:id
   * Delete lecture and decrement unit count
   */
  public async deleteLecture(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await adminLecturesService.deleteLecture(req.params.id);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/lectures/:id/toggle-free or /api/v1/lectures/:id/toggle-free
   */
  public async toggleLectureFree(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { lecture, message } = await adminLecturesService.toggleLectureFree(req.params.id);
      res.status(200).json({
        success: true,
        data: lecture,
        message
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUT /api/v1/admin/lectures/reorder
   * POST /api/v1/admin/lectures/reorder
   */
  public async reorderLectures(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await adminLecturesService.reorderLectures(req.body);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }
}

export const adminLecturesController = new AdminLecturesController();
