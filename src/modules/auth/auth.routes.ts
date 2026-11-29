import { Router } from 'express';
import { authController } from './controllers/auth.controller';
import { validateBody } from '../../middlewares/validate.middleware';
import { authenticateJwt, optionalAuthenticateJwt } from '../../middlewares/auth.middleware';
import { deviceLockGuard } from '../../middlewares/device-lock.middleware';
import { requireRoles } from '../../middlewares/role.middleware';
import { ROLES } from '../../common/constants/roles.constant';
import { completeProfileDtoSchema } from './dto/complete-profile.dto';
import {
  parentActivateLoginDtoSchema,
  parentLinkChildDtoSchema
} from './dto/parent-auth.dto';
import { demoLoginDtoSchema } from './services/demo-auth.service';
import { updateProfileDtoSchema } from './dto/update-profile.dto';
import { deviceDecisionDtoSchema } from './dto/device-decision.dto';
import { promoteStudentsDtoSchema, archiveStudentDtoSchema } from './dto/promote-students.dto';
import {
  adminLoginDtoSchema,
  setupAccessCodeDtoSchema,
  devDeviceLoginDtoSchema,
  teacherGoogleLoginDtoSchema,
  updateAdminSecurityDtoSchema
} from './dto/admin-portal-auth.dto';

// Router for /api/v1/auth
export const authRouter = Router();

// Router for /api/v1/admin/device-requests
export const adminDeviceRouter = Router();

// =============================================================================
// Public & Student Auth Endpoints (/api/v1/auth)
// =============================================================================

/**
 * POST /api/v1/auth/demo-login
 * Public passwordless Demo login for STUDENT (HA1001 Sec 1), PARENT, and SUPER_ADMIN.
 */
authRouter.post(
  '/demo-login',
  validateBody(demoLoginDtoSchema),
  authController.demoLogin
);

/**
 * POST /api/v1/auth/google-login
 * Disabled in Demo edition so the single demo student (HA1001) remains the only student in the dashboard.
 */
authRouter.post('/google-login', (_req, res) => {
  res.status(403).json({
    success: false,
    error: {
      code: 'DEMO_SINGLE_STUDENT_ONLY',
      message: 'النسخة التجريبية تتيح الدخول الفوري بحساب الطالب التجريبي (HA1001) فقط بدون إنشاء حسابات إضافية.'
    }
  });
});

/**
 * POST /api/v1/auth/register-student-direct
 * Disabled in Demo edition so extra student accounts are not created.
 */
authRouter.post('/register-student-direct', (_req, res) => {
  res.status(403).json({
    success: false,
    error: {
      code: 'DEMO_SINGLE_STUDENT_ONLY',
      message: 'النسخة التجريبية تتيح الدخول الفوري بحساب الطالب التجريبي (HA1001) فقط بدون إنشاء حسابات إضافية.'
    }
  });
});

/**
 * PATCH /api/v1/auth/profile
 * Allows authenticated students to update their personal information and avatar.
 */
authRouter.patch(
  '/profile',
  authenticateJwt,
  requireRoles(ROLES.STUDENT),
  validateBody(updateProfileDtoSchema),
  authController.updateProfile
);

/**
 * POST /api/v1/auth/student-code-login
 * Direct HA Code authentication for enrolled students.
 */
authRouter.post(
  '/student-code-login',
  authController.studentCodeLogin
);

/**
 * POST /api/v1/auth/complete-student-profile
 * Protected student endpoint: validates 5-level placement + governorate, generates atomic HAxxxx code.
 */
authRouter.post(
  '/complete-student-profile',
  authenticateJwt,
  deviceLockGuard,
  requireRoles(ROLES.STUDENT),
  validateBody(completeProfileDtoSchema),
  authController.completeStudentProfile
);

/**
 * POST /api/v1/auth/parent-activate-login
 * Public parent endpoint: matches parentPhone + studentCode (HAxxxx), links student and signs parent JWT.
 */
authRouter.post(
  '/parent-activate-login',
  validateBody(parentActivateLoginDtoSchema),
  authController.parentActivateLogin
);

/**
 * POST /api/v1/auth/parent/link-additional-child
 * Protected parent endpoint: links additional child to authenticated parent.
 */
authRouter.post(
  '/parent/link-additional-child',
  authenticateJwt,
  requireRoles(ROLES.PARENT),
  validateBody(parentLinkChildDtoSchema),
  authController.parentLinkAdditionalChild
);

/**
 * GET /api/v1/auth/admin-portal-status
 * Public non-sensitive status probe indicating whether secret codes / Google access are configured.
 */
authRouter.get(
  '/admin-portal-status',
  authController.getAdminPortalStatus
);

/**
 * POST /api/v1/auth/teacher-setup-code
 * Initial one-time setup for Eng. Heba's Teacher access code via 5-click Footer portal.
 */
authRouter.post(
  '/teacher-setup-code',
  validateBody(setupAccessCodeDtoSchema),
  authController.setupTeacherAccessCode
);

/**
 * POST /api/v1/auth/dev-setup-code
 * Strict one-time registration for Developer secret code via 12-click Navbar portal.
 */
authRouter.post(
  '/dev-setup-code',
  validateBody(setupAccessCodeDtoSchema),
  authController.setupDevAccessCode
);

/**
 * POST /api/v1/auth/teacher-google-login
 * Authenticates Teacher (Super Admin) via Google OAuth popup from 5-click Footer portal.
 */
authRouter.post(
  '/teacher-google-login',
  validateBody(teacherGoogleLoginDtoSchema),
  authController.teacherGoogleLogin
);

/**
 * POST /api/v1/auth/admin-login
 * Verifies Teacher (5-click Footer) or Developer (12-click Nav) access code and issues HS512 JWT.
 */
authRouter.post(
  '/admin-login',
  validateBody(adminLoginDtoSchema),
  authController.adminLogin
);

/**
 * POST /api/v1/auth/dev-device-login
 * Passwordless Developer login on previously trusted device (12-click Navbar entry).
 */
authRouter.post(
  '/dev-device-login',
  validateBody(devDeviceLoginDtoSchema),
  authController.devDeviceLogin
);

/**
 * GET /api/v1/auth/device-status
 * POST /api/v1/auth/check-device-status
 * Checks if the calling device has been approved by Eng. Heba Abdel-Wahab.
 * Optional authentication allows unapproved devices waiting for approval to query status via X-Device-UUID.
 */
authRouter.get(
  '/device-status',
  optionalAuthenticateJwt,
  authController.checkDeviceStatus
);

authRouter.post(
  '/check-device-status',
  optionalAuthenticateJwt,
  authController.checkDeviceStatus
);

// =============================================================================
// Super Admin Device Management Endpoints (/api/v1/admin/device-requests)
// =============================================================================

/**
 * GET /api/v1/admin/device-requests
 * Protected Super Admin endpoint: lists all pending device requests.
 */
adminDeviceRouter.get(
  '/',
  authenticateJwt,
  requireRoles(ROLES.SUPER_ADMIN),
  authController.getPendingDeviceRequests
);

/**
 * POST /api/v1/admin/device-requests/:studentId/decide
 * Protected Super Admin endpoint: approves additively via $push or rejects device request.
 */
adminDeviceRouter.post(
  '/:studentId/decide',
  authenticateJwt,
  requireRoles(ROLES.SUPER_ADMIN),
  validateBody(deviceDecisionDtoSchema),
  authController.decideDeviceRequest
);

adminDeviceRouter.patch(
  '/:studentId/approve',
  authenticateJwt,
  requireRoles(ROLES.SUPER_ADMIN),
  (req, res, next) => {
    req.body = { action: 'APPROVE' };
    authController.decideDeviceRequest(req, res, next);
  }
);

adminDeviceRouter.patch(
  '/:studentId/reject',
  authenticateJwt,
  requireRoles(ROLES.SUPER_ADMIN),
  (req, res, next) => {
    req.body = { action: 'REJECT' };
    authController.decideDeviceRequest(req, res, next);
  }
);

// Router for /api/v1/admin/users
export const adminUsersRouter = Router();

adminUsersRouter.use(authenticateJwt, requireRoles(ROLES.SUPER_ADMIN));

adminUsersRouter.get(
  '/students',
  authController.getAllStudents
);

adminUsersRouter.post(
  '/students/promote',
  validateBody(promoteStudentsDtoSchema),
  authController.promoteStudents
);

adminUsersRouter.patch(
  '/students/:studentId/archive',
  validateBody(archiveStudentDtoSchema),
  authController.setStudentArchiveStatus
);

adminUsersRouter.delete(
  '/students/:studentId/devices/:deviceUuid',
  authController.revokeStudentDevice
);

adminUsersRouter.delete(
  '/students/:studentId/devices',
  authController.revokeAllStudentDevices
);

adminUsersRouter.delete(
  '/students/:studentId',
  authController.permanentlyDeleteStudent
);

adminUsersRouter.get(
  '/security-access',
  authController.getAdminSecuritySettings
);

adminUsersRouter.patch(
  '/security-access',
  validateBody(updateAdminSecurityDtoSchema),
  authController.updateAdminSecuritySettings
);
