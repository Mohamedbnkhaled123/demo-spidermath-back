import { Request, Response, NextFunction } from 'express';
import { authService } from '../services/auth.service';
import { demoAuthService } from '../services/demo-auth.service';
import { studentPromotionService } from '../services/student-promotion.service';
import { createSuccessResponse, createErrorResponse } from '../../../common/interfaces/api-response.interface';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';

export class AuthController {
  /**
   * POST /api/v1/auth/demo-login
   * Passwordless 1-click Demo role login (STUDENT HA1001, PARENT, SUPER_ADMIN).
   */
  public async demoLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const deviceUuid = req.body?.deviceUuid || req.header('X-Device-UUID') || undefined;
      const result = await demoAuthService.demoLoginByRole(
        { role: req.body.role, deviceUuid },
        req.ip
      );
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/google-login
   */
  public async googleLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
 
      const result = await authService.loginWithGoogle(req.body, req.ip);

      if (result.isPendingApproval) {
        res.status(423).json(
          createErrorResponse(
            ERROR_CODES.DEVICE_PENDING_APPROVAL_423,
            result.message || 'Waiting for Eng. Heba Abdel-Wahab approval for this device',
            {
              existingDevicesActive: result.existingDevicesActive,
              deviceUuid: result.deviceUuid,
              studentId: result.studentId,
              studentCode: result.studentCode
            }
          )
        );
        return;
      }

      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/complete-student-profile
   */
  public async completeStudentProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const studentId = req.user!.sub;
      const result = await authService.completeStudentProfile(studentId, req.body);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/register-student-direct
   */
  public async registerStudentDirect(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await authService.registerStudentDirect(req.body, req.ip);
      res.status(201).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/auth/profile
   */
  public async updateProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const studentId = req.user!.sub;
      const result = await authService.updateStudentProfile(studentId, req.body);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/student-code-login
   */
  public async studentCodeLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await authService.studentCodeLogin({
        student_ha_code: req.body.student_ha_code,
        deviceUuid: req.header('X-Device-UUID') || req.body.deviceUuid,
        placementAttemptId: req.body.placementAttemptId
      });
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/parent-activate-login
   */
  public async parentActivateLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await authService.parentActivateLogin(req.body, req.ip);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/parent/link-additional-child
   */
  public async parentLinkAdditionalChild(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parentId = req.user!.sub;
      const result = await authService.parentLinkAdditionalChild(parentId, req.body);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/device-requests
   */
  public async getPendingDeviceRequests(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const requests = await authService.getPendingDeviceRequests();
      res.status(200).json(createSuccessResponse(requests, { totalCount: requests.length }));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/device-requests/:studentId/decide
   */
  public async decideDeviceRequest(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const studentId = req.params.studentId!;
      const result = await authService.decideDeviceRequest(studentId, req.body);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/users/students
   */
  public async getAllStudents(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const students = await authService.getAllStudents();
      res.status(200).json(createSuccessResponse(students, { totalCount: students.length }));
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/auth/admin-portal-status
   */
  public async getAdminPortalStatus(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await authService.getAdminPortalStatus();
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/teacher-setup-code
   */
  public async setupTeacherAccessCode(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await authService.setupTeacherAccessCode(req.body, req.ip);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/dev-setup-code
   */
  public async setupDevAccessCode(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const deviceUuid = req.body?.deviceUuid || req.deviceUuid || req.header('X-Device-UUID');
      const result = await authService.setupDevAccessCode({ ...req.body, deviceUuid }, req.ip);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/admin-login
   */
  public async adminLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const deviceUuid = req.body?.deviceUuid || req.deviceUuid || req.header('X-Device-UUID');
      const result = await authService.adminLogin({ ...req.body, deviceUuid }, req.ip);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/dev-device-login
   */
  public async devDeviceLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await authService.devDeviceLogin(req.body, req.ip);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/auth/teacher-google-login
   */
  public async teacherGoogleLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await authService.teacherGoogleLogin(req.body, req.ip);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/users/security-access
   */
  public async getAdminSecuritySettings(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await authService.getAdminSecuritySettings();
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/users/security-access
   */
  public async updateAdminSecuritySettings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await authService.updateAdminSecuritySettings(req.body);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/auth/device-status
   * POST /api/v1/auth/check-device-status
   * Checks approval state of calling device. Works with JWT or device UUID.
   */
  public async checkDeviceStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const studentId =
        (req.query && (req.query.studentId as string)) ||
        (req.body && req.body.studentId);
      const studentCode =
        (req.query && (req.query.studentCode as string)) ||
        (req.body && req.body.studentCode);
      const deviceUuid =
        req.deviceUuid ||
        req.header('X-Device-UUID') ||
        (req.body && req.body.deviceUuid) ||
        (req.query && (req.query.deviceUuid as string));

      const result = await authService.checkDeviceStatusForTarget({
        studentId,
        studentCode,
        authenticatedStudentId: req.user?.sub,
        deviceUuid: deviceUuid || ''
      });
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/users/students/promote
   */
  public async promoteStudents(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await studentPromotionService.promoteStudents(req.body);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/admin/users/students/:studentId/archive
   */
  public async setStudentArchiveStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const studentId = req.params.studentId!;
      const result = await studentPromotionService.setStudentArchiveStatus(studentId, !!req.body?.archived);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/admin/users/students/:studentId
   */
  public async permanentlyDeleteStudent(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const studentId = req.params.studentId!;
      const result = await studentPromotionService.permanentlyDeleteStudent(studentId);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/admin/users/students/:studentId/devices/:deviceUuid
   */
  public async revokeStudentDevice(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const studentId = req.params.studentId!;
      const deviceUuid = decodeURIComponent(req.params.deviceUuid || '');
      const result = await authService.revokeStudentDevice(studentId, deviceUuid);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/admin/users/students/:studentId/devices
   */
  public async revokeAllStudentDevices(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const studentId = req.params.studentId!;
      const result = await authService.revokeAllStudentDevices(studentId);
      res.status(200).json(createSuccessResponse(result));
    } catch (error) {
      next(error);
    }
  }
}

export const authController = new AuthController();
