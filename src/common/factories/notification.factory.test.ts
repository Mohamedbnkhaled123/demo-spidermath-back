import assert from 'node:assert/strict';
import { Types } from 'mongoose';
import { NotificationFactory } from './notification.factory';
import { ROLES } from '../constants/roles.constant';

console.log('Running NotificationFactory User Requirements Test Suite...\n');

// =============================================================================
// Requirement R1: Parent Notification Routing for Homework Graded Alerts
// =============================================================================
console.log('--- Test 1: Student Homework Graded Alert Action URL ---');
const studentSubmissionId = new Types.ObjectId();
const studentAlert = NotificationFactory.createHomeworkGradedAlert({
  recipientId: new Types.ObjectId(),
  recipientRole: ROLES.STUDENT,
  assessmentTitleAr: 'واجب الجبر',
  assessmentTitleEn: 'Algebra Homework',
  score: 18,
  totalPoints: 20,
  submissionId: studentSubmissionId,
  youtubeSolutionUrl: 'https://youtube.com/watch?v=sample'
});

assert.equal(
  studentAlert.action_url,
  `/student/submissions/${studentSubmissionId}/feedback`,
  'Student alert must route to student submission feedback'
);
assert.equal(studentAlert.recipient_role, ROLES.STUDENT);
assert.equal(studentAlert.alert_category, 'STUDENT_HOMEWORK_GRADED');
console.log('[PASS] Test 1 Passed: Student alert routes to /student/submissions/:id/feedback.');

console.log('--- Test 2: Student Homework Graded Alert Without Submission ID ---');
const studentAlertNoSub = NotificationFactory.createHomeworkGradedAlert({
  recipientId: new Types.ObjectId(),
  recipientRole: ROLES.STUDENT,
  assessmentTitleAr: 'واجب الهندسة',
  assessmentTitleEn: 'Geometry Homework',
  score: 15,
  totalPoints: 15,
  submissionId: null
});
assert.equal(studentAlertNoSub.action_url, null, 'Student alert with null submissionId must have null action_url');
console.log('[PASS] Test 2 Passed: Student alert with null submissionId resolves to null.');

console.log('--- Test 3: Parent Homework Graded Alert Action URL ---');
const parentSubmissionId = new Types.ObjectId();
const parentAlert = NotificationFactory.createHomeworkGradedAlert({
  recipientId: new Types.ObjectId(),
  recipientRole: ROLES.PARENT,
  assessmentTitleAr: 'واجب الجبر',
  assessmentTitleEn: 'Algebra Homework',
  score: 18,
  totalPoints: 20,
  submissionId: parentSubmissionId,
  youtubeSolutionUrl: 'https://youtube.com/watch?v=sample'
});

assert.equal(
  parentAlert.action_url,
  '/parent',
  'Parent alert must route to /parent to avoid roleGuard blocks'
);
assert.equal(parentAlert.recipient_role, ROLES.PARENT);
assert.equal(parentAlert.alert_category, 'STUDENT_HOMEWORK_GRADED');
console.log('[PASS] Test 3 Passed: Parent alert routes strictly to /parent.');

console.log('--- Test 4: Parent Homework Graded Alert Without Submission ID ---');
const parentAlertNoSub = NotificationFactory.createHomeworkGradedAlert({
  recipientId: new Types.ObjectId(),
  recipientRole: ROLES.PARENT,
  assessmentTitleAr: 'واجب الهندسة',
  assessmentTitleEn: 'Geometry Homework',
  score: 15,
  totalPoints: 15,
  submissionId: null
});
assert.equal(
  parentAlertNoSub.action_url,
  '/parent',
  'Parent alert must always route to /parent even if submissionId is null'
);
console.log('[PASS] Test 4 Passed: Parent alert without submissionId still routes to /parent.');

console.log('\n======================================================');
console.log('[PASS] ALL NOTIFICATION FACTORY TESTS VERIFIED! [PASS]');
console.log('======================================================\n');
