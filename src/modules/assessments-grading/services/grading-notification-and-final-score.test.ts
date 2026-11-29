import assert from 'node:assert/strict';
import { Types } from 'mongoose';
import { GradingService } from './grading.service';
import { SubmissionModel } from '../../../models/submission.model';
import { AssessmentModel } from '../../../models/assessment.model';
import { UserModel } from '../../../models/user.model';
import { GamificationLogModel } from '../../../models/gamification-log.model';
import { notificationDispatchService } from '../../gamification-alerts/services/notification-dispatch.service';
import { ROLES } from '../../../common/constants/roles.constant';

async function runTests() {
  console.log('Running Grading Notification & Post-Approval Final Score Test Suite...');

  const origSubFindById = SubmissionModel.findById;
  const origAsmFindById = AssessmentModel.findById;
  const origUserFindById = UserModel.findById;
  const origUserFind = UserModel.find;
  const origUserFindOne = UserModel.findOne;
  const origUserFindByIdAndUpdate = UserModel.findByIdAndUpdate;
  const origXpFindOne = GamificationLogModel.findOne;
  const origXpCreate = GamificationLogModel.create;
  const origDispatchOne = notificationDispatchService.dispatchOne;

  try {
    const gradingService = new GradingService();
    const adminId = new Types.ObjectId().toString();
    const studentId = new Types.ObjectId();
    const parentId = new Types.ObjectId();
    const assessmentId = new Types.ObjectId();
    const submissionId = new Types.ObjectId();
    const essayQ1Id = new Types.ObjectId();
    const essayQ2Id = new Types.ObjectId();

    const dispatchedNotifications: Array<{ recipientId: string; role: string; bodyAr: string }> = [];
    let xpCreatedCount = 0;

    const mockSubmission: any = {
      _id: submissionId,
      assessment_id: assessmentId,
      student_id: studentId,
      sync_queue_status: 'SYNCED_ONLINE',
      server_started_at: new Date(),
      client_started_at: new Date(),
      mcq_answers: [{ question_id: new Types.ObjectId(), selected_option_index: 0, is_correct: true, points_earned: 25 }],
      text_answers: [],
      essay_answers: [],
      uploaded_solution_imgs: [],
      mcq_auto_score: 25,
      essay_manual_score: 0,
      final_total_score: 25,
      is_final_score_overridden: false,
      result_visibility: 'HIDDEN_PENDING_TEACHER',
      teacher_feedback_notes: '',
      custom_mistake_cases: [],
      graded_at: null,
      save: async () => mockSubmission
    };

    const mockAssessment: any = {
      _id: assessmentId,
      title_ar: 'واجب الجبر',
      title_en: 'Algebra Homework',
      total_points: 35,
      xp_reward: 50,
      questions: [
        { _id: essayQ1Id, question_type: 'ESSAY_PHOTO', points: 5 },
        { _id: essayQ2Id, question_type: 'ESSAY_PHOTO', points: 5 }
      ]
    };

    const mockStudent: any = {
      _id: studentId,
      role: ROLES.STUDENT,
      full_name: 'طالب تجريبي',
      student_code: 'HA1001',
      parent_phone: '01099998888'
    };

    (SubmissionModel as any).findById = async () => mockSubmission;
    (AssessmentModel as any).findById = async () => mockAssessment;
    (UserModel as any).findById = async () => mockStudent;
    (UserModel as any).find = () => ({
      select: () => ({
        lean: async () => [{ _id: parentId }]
      })
    });
    (UserModel as any).findOne = () => ({
      select: () => ({
        lean: async () => ({ _id: parentId })
      })
    });
    (UserModel as any).findByIdAndUpdate = async () => mockStudent;
    (GamificationLogModel as any).findOne = async () => (xpCreatedCount > 0 ? { _id: new Types.ObjectId() } : null);
    (GamificationLogModel as any).create = async () => {
      xpCreatedCount += 1;
      return {};
    };
    (notificationDispatchService as any).dispatchOne = async (payload: any) => {
      dispatchedNotifications.push({
        recipientId: String(payload.recipient_id),
        role: payload.recipient_role,
        bodyAr: payload.body_ar
      });
    };

    // 1. Grade Q1 with 1.5 -> must stay PENDING and send ZERO notifications
    await gradingService.gradeSubmission(adminId, submissionId.toString(), {
      essay_manual_score: 1.5,
      teacher_feedback_notes: '',
      custom_mistake_cases: [],
      essay_answers: [{ question_id: essayQ1Id.toString(), points_earned: 1.5, decision: 'CUSTOM', teacher_note: '' }]
    });

    assert.equal(mockSubmission.result_visibility, 'HIDDEN_PENDING_TEACHER');
    assert.equal(mockSubmission.final_total_score, 26.5);
    assert.equal(dispatchedNotifications.length, 0, 'Grading Q1 must send 0 notifications');

    // 2. Adjust Q1 from 1.5 -> 3 -> must stay PENDING and send ZERO notifications
    await gradingService.gradeSubmission(adminId, submissionId.toString(), {
      essay_manual_score: 3,
      teacher_feedback_notes: '',
      custom_mistake_cases: [],
      essay_answers: [{ question_id: essayQ1Id.toString(), points_earned: 3, decision: 'CUSTOM', teacher_note: '' }]
    });

    assert.equal(mockSubmission.result_visibility, 'HIDDEN_PENDING_TEACHER');
    assert.equal(mockSubmission.final_total_score, 28);
    assert.equal(dispatchedNotifications.length, 0, 'Adjusting Q1 score must send 0 notifications');

    // 3. Grade Q2 (now ALL essay questions are graded) -> MUST STILL stay PENDING with ZERO notifications
    await gradingService.gradeSubmission(adminId, submissionId.toString(), {
      essay_manual_score: 5,
      teacher_feedback_notes: '',
      custom_mistake_cases: [],
      essay_answers: [
        { question_id: essayQ1Id.toString(), points_earned: 3, decision: 'CUSTOM', teacher_note: '' },
        { question_id: essayQ2Id.toString(), points_earned: 2, decision: 'CUSTOM', teacher_note: '' }
      ]
    });

    assert.equal(mockSubmission.result_visibility, 'HIDDEN_PENDING_TEACHER');
    assert.equal(mockSubmission.final_total_score, 30);
    assert.equal(dispatchedNotifications.length, 0, 'Grading all essay questions must NOT auto-publish or notify');

    // 4. Attempting to edit final score BEFORE approval must be rejected with 400
    await assert.rejects(
      () => gradingService.updatePublishedFinalScore(adminId, submissionId.toString(), 32),
      (err: any) => err && err.statusCode === 400,
      'Must reject final score override while submission is PENDING'
    );

    // 5. Explicit approval -> transitions to PUBLISHED and dispatches ONCE (1 student + 1 parent)
    await gradingService.approveSubmission(adminId, submissionId.toString());

    assert.equal(mockSubmission.result_visibility, 'PUBLISHED_TO_STUDENT_AND_PARENT');
    assert.equal(mockSubmission.final_total_score, 30);
    assert.equal(dispatchedNotifications.length, 2, 'Approval must dispatch exactly 1 student + 1 parent notification');
    assert.equal(xpCreatedCount, 1, 'XP must be awarded exactly once');
    assert.ok(dispatchedNotifications[0]?.bodyAr.includes('30/35'));

    // 6. Post-approval final score override -> rejects out of range, accepts valid score with 0 extra notifications
    await assert.rejects(
      () => gradingService.updatePublishedFinalScore(adminId, submissionId.toString(), 40),
      (err: any) => err && err.statusCode === 400,
      'Must reject final score exceeding total_points'
    );

    await assert.rejects(
      () => gradingService.updatePublishedFinalScore(adminId, submissionId.toString(), -1),
      (err: any) => err && err.statusCode === 400,
      'Must reject negative final score'
    );

    await gradingService.updatePublishedFinalScore(adminId, submissionId.toString(), 33.5);
    assert.equal(mockSubmission.final_total_score, 33.5);
    assert.equal(mockSubmission.is_final_score_overridden, true);
    assert.equal(dispatchedNotifications.length, 2, 'Overriding final score must NOT send duplicate notifications');

    // 7. Saving teacher note after final score override must preserve overridden score and send 0 extra notifications
    await gradingService.gradeSubmission(adminId, submissionId.toString(), {
      essay_manual_score: 5,
      teacher_feedback_notes: 'أحسنت يا بطل',
      custom_mistake_cases: [],
      essay_answers: [],
      publish: false,
      preserve_final_score: true
    });

    assert.equal(mockSubmission.final_total_score, 33.5, 'Overridden final score must be preserved when saving teacher note');
    assert.equal(mockSubmission.teacher_feedback_notes, 'أحسنت يا بطل');
    assert.equal(dispatchedNotifications.length, 2, 'Saving note on published submission must NOT send duplicate notifications');

    // 8. Even if publish: true is sent on an already-published submission, ZERO duplicate notifications are dispatched
    await gradingService.gradeSubmission(adminId, submissionId.toString(), {
      essay_manual_score: 5,
      teacher_feedback_notes: 'ملاحظة محدثة',
      custom_mistake_cases: [],
      essay_answers: [],
      publish: true,
      preserve_final_score: true
    });
    assert.equal(dispatchedNotifications.length, 2, 'Re-publishing an already-published submission must send 0 extra notifications');

    console.log('[PASS] All Grading Notification & Post-Approval Final Score tests passed!');
  } finally {
    (SubmissionModel as any).findById = origSubFindById;
    (AssessmentModel as any).findById = origAsmFindById;
    (UserModel as any).findById = origUserFindById;
    (UserModel as any).find = origUserFind;
    (UserModel as any).findOne = origUserFindOne;
    (UserModel as any).findByIdAndUpdate = origUserFindByIdAndUpdate;
    (GamificationLogModel as any).findOne = origXpFindOne;
    (GamificationLogModel as any).create = origXpCreate;
    (notificationDispatchService as any).dispatchOne = origDispatchOne;
  }
}

runTests().catch((err) => {
  console.error('[FAIL] Grading Notification & Final Score tests failed:', err);
  process.exit(1);
});
