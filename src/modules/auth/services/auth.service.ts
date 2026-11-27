import { UserRole } from '../../../common/constants/roles.constant';
import { GoogleLoginDto } from '../dto/google-login.dto';
import {
  AdminLoginDto,
  SetupAccessCodeDto,
  DevDeviceLoginDto,
  TeacherGoogleLoginDto,
  UpdateAdminSecurityDto
} from '../dto/admin-portal-auth.dto';
import { CompleteProfileDto } from '../dto/complete-profile.dto';
import { ParentActivateLoginDto, ParentLinkChildDto } from '../dto/parent-auth.dto';
import { DirectRegisterStudentDto } from '../dto/direct-register.dto';
import { UpdateProfileDto } from '../dto/update-profile.dto';
import { DeviceDecisionDto } from '../dto/device-decision.dto';
import { generateAuthToken } from './auth-token-oauth.helper';
import { studentParentAuthService } from './student-parent-auth.service';
import { deviceSecurityService } from './device-security.service';
import { AdminPortalAuthService } from './admin-portal-auth.service';

export class AuthService {
  private readonly adminPortalAuth = new AdminPortalAuthService();

  /**
   * Generates a 512-bit signed JWT using HS512 algorithm.
   */
  public generateToken(payload: {
    sub: string;
    role: UserRole;
    deviceUuid: string;
    studentCode?: string;
  }): string {
    return generateAuthToken(payload);
  }

  public async loginWithGoogle(dto: GoogleLoginDto, ipAddress?: string) {
    return studentParentAuthService.loginWithGoogle(dto, ipAddress);
  }

  public async completeStudentProfile(studentId: string, dto: CompleteProfileDto) {
    return studentParentAuthService.completeStudentProfile(studentId, dto);
  }

  public async registerStudentDirect(
    dto: DirectRegisterStudentDto,
    ipAddress: string = '127.0.0.1'
  ) {
    return studentParentAuthService.registerStudentDirect(dto, ipAddress);
  }

  public async updateStudentProfile(studentId: string, dto: UpdateProfileDto) {
    return studentParentAuthService.updateStudentProfile(studentId, dto);
  }

  public async studentCodeLogin(dto: {
    student_ha_code: string;
    deviceUuid?: string;
    placementAttemptId?: string;
  }) {
    return studentParentAuthService.studentCodeLogin(dto);
  }

  public async parentActivateLogin(dto: ParentActivateLoginDto, ipAddress?: string) {
    return studentParentAuthService.parentActivateLogin(dto, ipAddress);
  }

  public async parentLinkAdditionalChild(parentId: string, dto: ParentLinkChildDto) {
    return studentParentAuthService.parentLinkAdditionalChild(parentId, dto);
  }

  public async getPendingDeviceRequests() {
    return deviceSecurityService.getPendingDeviceRequests();
  }

  public async decideDeviceRequest(studentId: string, dto: DeviceDecisionDto) {
    return deviceSecurityService.decideDeviceRequest(studentId, dto);
  }

  public async revokeStudentDevice(studentId: string, deviceUuid: string) {
    return deviceSecurityService.revokeStudentDevice(studentId, deviceUuid);
  }

  public async revokeAllStudentDevices(studentId: string) {
    return deviceSecurityService.revokeAllStudentDevices(studentId);
  }

  public async getAllStudents() {
    return deviceSecurityService.getAllStudents();
  }

  public async checkDeviceStatusForTarget(params: {
    studentId?: string;
    studentCode?: string;
    authenticatedStudentId?: string;
    deviceUuid?: string;
  }) {
    return deviceSecurityService.checkDeviceStatusForTarget(params);
  }

  public async checkDeviceStatus(studentId: string, deviceUuid: string) {
    return deviceSecurityService.checkDeviceStatus(studentId, deviceUuid);
  }

  public async getAdminPortalStatus() {
    return this.adminPortalAuth.getAdminPortalStatus();
  }

  public async setupTeacherAccessCode(dto: SetupAccessCodeDto, ipAddress?: string) {
    return this.adminPortalAuth.setupTeacherAccessCode(dto, ipAddress);
  }

  public async setupDevAccessCode(dto: SetupAccessCodeDto, ipAddress?: string) {
    return this.adminPortalAuth.setupDevAccessCode(dto, ipAddress);
  }

  public async adminLogin(dto: AdminLoginDto, ipAddress?: string) {
    return this.adminPortalAuth.adminLogin(dto, ipAddress);
  }

  public async devDeviceLogin(dto: DevDeviceLoginDto, ipAddress?: string) {
    return this.adminPortalAuth.devDeviceLogin(dto, ipAddress);
  }

  public async teacherGoogleLogin(dto: TeacherGoogleLoginDto, ipAddress?: string) {
    return this.adminPortalAuth.teacherGoogleLogin(dto, ipAddress);
  }

  public async getAdminSecuritySettings() {
    return this.adminPortalAuth.getAdminSecuritySettings();
  }

  public async updateAdminSecuritySettings(dto: UpdateAdminSecurityDto) {
    return this.adminPortalAuth.updateAdminSecuritySettings(dto);
  }
}

export const authService = new AuthService();
