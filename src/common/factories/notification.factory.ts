import { Types } from 'mongoose';
import { INotification } from '../../models/notification.model';
import { ROLES } from '../constants/roles.constant';

/**
 * Spider Math NotificationFactory
 * Centralized, typed factory for constructing localized, role-targeted notification payloads.
 * Strictly adheres to RULES.md Section 4.1 & Section 5.1 (Zero Image Bloat, optional YouTube solution URL).
 */
export class NotificationFactory {
  /**
   * Generates notification for Super Admin when a student logs in from a 2nd unrecognized device.
   */
  static createAdminDeviceApprovalAlert(params: {
    adminId: Types.ObjectId;
    studentId: Types.ObjectId;
    studentName: string;
    studentCode?: string;
    deviceType: string;
    browserInfo: string;
  }): Omit<INotification, 'created_at'> {
    const codeTag = params.studentCode ? ` (${params.studentCode})` : '';
    return {
      recipient_id: params.adminId,
      recipient_role: ROLES.SUPER_ADMIN,
      alert_category: 'ADMIN_DEVICE_APPROVAL_REQ',
      title_ar: `طلب اعتماد جهاز جديد${codeTag}`,
      title_en: `New Device Approval Request${codeTag}`,
      body_ar: `طلب الطالب ${params.studentName}${codeTag} تسجيل الدخول من جهاز جديد (${params.deviceType} - ${params.browserInfo}). يرجى المراجعة والاعتماد.`,
      body_en: `Student ${params.studentName}${codeTag} requested access from a new device (${params.deviceType} - ${params.browserInfo}). Click to review.`,
      action_url: `/admin/device-requests`,
      batch_counter: 1,
      is_read: false
    };
  }

  /**
   * Generates notification for Super Admin when submissions batch accumulates.
   */
  static createAdminBatchedSubmissionsAlert(params: {
    adminId: Types.ObjectId;
    assessmentId: Types.ObjectId;
    assessmentTitleAr: string;
    assessmentTitleEn: string;
    batchCount: number;
  }): Omit<INotification, 'created_at'> {
    return {
      recipient_id: params.adminId,
      recipient_role: ROLES.SUPER_ADMIN,
      alert_category: 'ADMIN_BATCHED_SUBMISSIONS',
      title_ar: `دفعة تسليمات جديدة (${params.batchCount} طلاب)`,
      title_en: `New Submissions Batch (${params.batchCount} Students)`,
      body_ar: `قام ${params.batchCount} طلاب بتسليم "${params.assessmentTitleAr}" بانتظار المراجعة والتصحيح.`,
      body_en: `${params.batchCount} students submitted "${params.assessmentTitleEn}" awaiting grading review.`,
      action_url: `/admin/grading-studio/${params.assessmentId.toString()}`,
      batch_counter: params.batchCount,
      is_read: false
    };
  }

  /**
   * Generates notification for Student/Parent when homework is graded by Eng. Heba Abdel-Wahab.
   */
  static createHomeworkGradedAlert(params: {
    recipientId: Types.ObjectId;
    recipientRole: typeof ROLES.STUDENT | typeof ROLES.PARENT;
    assessmentTitleAr: string;
    assessmentTitleEn: string;
    score: number;
    totalPoints: number;
    youtubeSolutionUrl?: string | null;
    submissionId?: Types.ObjectId | string | null;
  }): Omit<INotification, 'created_at'> {
    return {
      recipient_id: params.recipientId,
      recipient_role: params.recipientRole,
      alert_category: 'STUDENT_HOMEWORK_GRADED',
      title_ar: `تم تصحيح الواجب: ${params.assessmentTitleAr}`,
      title_en: `Homework Graded: ${params.assessmentTitleEn}`,
      body_ar: `الدرجة النهائية: ${params.score}/${params.totalPoints}. اضغط لعرض ملاحظات المهندسة هبة عبدالوهاب ورابط فيديو الحل على يوتيوب.`,
      body_en: `Final Score: ${params.score}/${params.totalPoints}. Click to view Eng. Heba Abdel-Wahab's feedback and YouTube solution link.`,
      action_url: params.recipientRole === ROLES.PARENT
        ? '/parent'
        : (params.submissionId ? `/student/submissions/${params.submissionId}/feedback` : null),
      youtube_solution_url: params.youtubeSolutionUrl ?? null,
      batch_counter: 1,
      is_read: false
    };
  }

  /**
   * Generates notification for Student when their new device has been approved.
   */
  static createDeviceApprovedAlert(params: {
    recipientId: Types.ObjectId;
    deviceType: string;
  }): Omit<INotification, 'created_at'> {
    return {
      recipient_id: params.recipientId,
      recipient_role: ROLES.STUDENT,
      alert_category: 'STUDENT_UNIT_ACTIVATED',
      title_ar: 'تم اعتماد جهازك الجديد بنجاح',
      title_en: 'New Device Approved Successfully',
      body_ar: `تم اعتماد جهازك (${params.deviceType}) بواسطة المهندسة هبة عبدالوهاب. يمكنك الآن متابعة دروسك عليه بحرية.`,
      body_en: `Your device (${params.deviceType}) has been approved by Eng. Heba Abdel-Wahab. You can now access your lessons.`,
      action_url: `/student`,
      batch_counter: 1,
      is_read: false
    };
  }

  /**
   * Generates notification for Student when a study unit / subscription is activated.
   */
  static createUnitActivatedAlert(params: {
    recipientId: Types.ObjectId;
    unitId: Types.ObjectId | string;
    unitTitleAr: string;
    unitTitleEn?: string;
  }): Omit<INotification, 'created_at'> {
    const enTitle = params.unitTitleEn || params.unitTitleAr;
    return {
      recipient_id: params.recipientId,
      recipient_role: ROLES.STUDENT,
      alert_category: 'STUDENT_UNIT_ACTIVATED',
      title_ar: `تم تفعيل الوحدة: ${params.unitTitleAr}`,
      title_en: `Unit Activated: ${enTitle}`,
      body_ar: `تم تفعيل اشتراكك في "${params.unitTitleAr}" بنجاح. يمكنك البدء بمشاهدة المحاضرات وحل التمارين الآن.`,
      body_en: `Your access to "${enTitle}" is now active. Start watching lectures and solving exercises right away.`,
      action_url: `/student/units/${params.unitId.toString()}`,
      batch_counter: 1,
      is_read: false
    };
  }

  /**
   * Generates notification for subscribed Students when a new lecture is added to a unit.
   */
  static createNewLectureAlert(params: {
    recipientId: Types.ObjectId;
    unitId: Types.ObjectId | string;
    lectureTitleAr: string;
    lectureTitleEn?: string;
    unitTitleAr?: string;
  }): Omit<INotification, 'created_at'> {
    const enTitle = params.lectureTitleEn || params.lectureTitleAr;
    const unitSuffix = params.unitTitleAr ? ` في ${params.unitTitleAr}` : '';
    return {
      recipient_id: params.recipientId,
      recipient_role: ROLES.STUDENT,
      alert_category: 'STUDENT_NEW_LECTURE',
      title_ar: `محاضرة جديدة: ${params.lectureTitleAr}`,
      title_en: `New Lecture: ${enTitle}`,
      body_ar: `تمت إضافة محاضرة جديدة "${params.lectureTitleAr}"${unitSuffix}. اضغط لبدء المشاهدة الآن.`,
      body_en: `A new lecture "${enTitle}" has been published. Click to watch now.`,
      action_url: `/student/units/${params.unitId.toString()}`,
      batch_counter: 1,
      is_read: false
    };
  }

  /**
   * Generates notification for Students when a new quiz or homework is published.
   */
  static createNewAssessmentAlert(params: {
    recipientId: Types.ObjectId;
    assessmentId: Types.ObjectId | string;
    titleAr: string;
    titleEn?: string;
    assessmentType: string;
  }): Omit<INotification, 'created_at'> {
    const isHomework = params.assessmentType === 'HOMEWORK';
    const typeAr = isHomework ? 'واجب جديد' : 'امتحان جديد';
    const typeEn = isHomework ? 'New Homework' : 'New Quiz';
    const enTitle = params.titleEn || params.titleAr;
    return {
      recipient_id: params.recipientId,
      recipient_role: ROLES.STUDENT,
      alert_category: 'STUDENT_NEW_ASSESSMENT',
      title_ar: `${typeAr}: ${params.titleAr}`,
      title_en: `${typeEn}: ${enTitle}`,
      body_ar: `تم نشر ${typeAr} بعنوان "${params.titleAr}". اضغط للبدء في الحل الآن.`,
      body_en: `${typeEn} "${enTitle}" is now available. Click to start solving.`,
      action_url: `/student/assessments/${params.assessmentId.toString()}`,
      batch_counter: 1,
      is_read: false
    };
  }

  /**
   * Generates notification for Super Admin when a new placement lead registers.
   */
  static createAdminNewLeadAlert(params: {
    adminId: Types.ObjectId;
    studentName: string;
    phone: string;
    gradeLevel: string;
    scorePct: number;
  }): Omit<INotification, 'created_at'> {
    return {
      recipient_id: params.adminId,
      recipient_role: ROLES.SUPER_ADMIN,
      alert_category: 'ADMIN_NEW_LEAD_INSTANT',
      title_ar: `طالب جديد من اختبار تحديد المستوى`,
      title_en: `New Placement Lead`,
      body_ar: `سجّل الطالب ${params.studentName} (${params.phone}) نتيجة ${params.scorePct}% في صف ${params.gradeLevel}.`,
      body_en: `Student ${params.studentName} (${params.phone}) scored ${params.scorePct}% in ${params.gradeLevel}.`,
      action_url: `/admin/leads`,
      batch_counter: 1,
      is_read: false
    };
  }

  /**
   * Generates instant notification for Super Admin when a student submits an assessment.
   */
  static createAdminSubmissionReceivedAlert(params: {
    adminId: Types.ObjectId;
    studentName: string;
    studentCode?: string | null;
    assessmentId: Types.ObjectId | string;
    assessmentTitleAr: string;
    assessmentTitleEn?: string;
  }): Omit<INotification, 'created_at'> {
    const codeTag = params.studentCode ? ` (${params.studentCode})` : '';
    const enTitle = params.assessmentTitleEn || params.assessmentTitleAr;
    return {
      recipient_id: params.adminId,
      recipient_role: ROLES.SUPER_ADMIN,
      alert_category: 'ADMIN_BATCHED_SUBMISSIONS',
      title_ar: `تسليم جديد: ${params.assessmentTitleAr}`,
      title_en: `New Submission: ${enTitle}`,
      body_ar: `قام الطالب ${params.studentName}${codeTag} بتسليم إجاباته في "${params.assessmentTitleAr}".`,
      body_en: `Student ${params.studentName}${codeTag} submitted "${enTitle}".`,
      action_url: `/admin/grading-studio/${params.assessmentId.toString()}`,
      batch_counter: 1,
      is_read: false
    };
  }

  /**
   * Generates instant notification for Parent when their child submits an assessment.
   */
  static createParentSubmissionReceivedAlert(params: {
    recipientId: Types.ObjectId;
    studentName: string;
    assessmentTitleAr: string;
    assessmentTitleEn?: string;
  }): Omit<INotification, 'created_at'> {
    const enTitle = params.assessmentTitleEn || params.assessmentTitleAr;
    return {
      recipient_id: params.recipientId,
      recipient_role: ROLES.PARENT,
      alert_category: 'STUDENT_NEW_ASSESSMENT',
      title_ar: `تسليم واجب: ${params.assessmentTitleAr}`,
      title_en: `Homework Submitted: ${enTitle}`,
      body_ar: `قام ابنكم ${params.studentName} بتسليم إجابات "${params.assessmentTitleAr}" بنجاح، وسيتم إشعاركم فور اعتماد النتيجة.`,
      body_en: `Your child ${params.studentName} submitted "${enTitle}". You will be notified once graded.`,
      action_url: '/parent',
      batch_counter: 1,
      is_read: false
    };
  }
}
