import mongoose, { Types } from 'mongoose';
import { AssessmentModel, IAssessmentDocument } from '../../../models/assessment.model';
import { SubmissionModel } from '../../../models/submission.model';
import { UserModel } from '../../../models/user.model';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { ROLES } from '../../../common/constants/roles.constant';
import { getCompatibleCurriculumsForQuery } from '../../../common/constants/curriculum-hierarchy.constant';
import {
  assertStudentTrackCompatibleOrSubscribed,
  getActiveSubscribedUnitIds
} from '../../../common/utils/academic-access.util';
import { isParentAuthorizedForStudent } from '../../../common/utils/parent-lookup.util';
import {
  IQuestionReviewResponseDto,
  ISolutionImageResponseDto,
  toSolutionImageResponseDto
} from '../dto/assessment-response.dto';
import {
  ADMIN_FULL_ASSESSMENT_PROJECTION,
  FEEDBACK_ANSWER_KEY_PROJECTION,
  STUDENT_SAFE_ASSESSMENT_PROJECTION,
  buildSubmissionMistakeCases,
  mapStudentSubmissionSummary,
  resolveExpiredSubmissionUpdate,
  resolveSafeEnglishTitle
} from './assessment-submission.helpers';

export class AssessmentFeedbackQueryService {
  /**
   * Lists assessments with optional filters and strict grade-level isolation for students.
   */
  public async getAssessments(
    query: {
      unitPackageId?: string;
      lectureId?: string;
      curriculum?: string;
      gradeLevel?: string;
      academicTerm?: string;
      isPublished?: boolean;
      studentId?: string;
    },
    isSuperAdmin = false
  ): Promise<Partial<IAssessmentDocument>[]> {
    const filter: Record<string, any> = {};
    const andConditions: Record<string, any>[] = [];

    if (query.unitPackageId && Types.ObjectId.isValid(query.unitPackageId)) {
      filter.unit_package_id = new Types.ObjectId(query.unitPackageId);
    }
    if (query.lectureId && Types.ObjectId.isValid(query.lectureId)) {
      filter.lecture_id = new Types.ObjectId(query.lectureId);
    }
    if (!isSuperAdmin) {
      filter.is_published = true;
      filter['questions.0'] = { $exists: true };
    }

    if (query.studentId && !isSuperAdmin) {
      if (Types.ObjectId.isValid(query.studentId)) {
        const [student, activeSubData] = await Promise.all([
          UserModel.findById(query.studentId).select('grade_level curriculum').lean(),
          getActiveSubscribedUnitIds(query.studentId, {
            includeNoExpiry: true,
            select: 'unit_package_id'
          })
        ]);
        const subscribedUnitIds = activeSubData.unitIds;

        const gradeScope: Record<string, any> = {};
        if (student && student.grade_level) {
          gradeScope.grade_level = student.grade_level;
          if (student.curriculum) {
            const compat = getCompatibleCurriculumsForQuery(student.curriculum, student.grade_level);
            gradeScope.curriculum =
              compat.length > 1 ? { $in: compat } : compat[0] || student.curriculum;
          }
        }
        if (query.academicTerm) {
          gradeScope.$or = this.buildAcademicTermOrFilter(query.academicTerm);
        }

        if (subscribedUnitIds.length > 0 && Object.keys(gradeScope).length > 0) {
          andConditions.push({
            $or: [gradeScope, { unit_package_id: { $in: subscribedUnitIds } }]
          });
        } else if (Object.keys(gradeScope).length > 0) {
          Object.assign(filter, gradeScope);
        }
      }
    } else {
      if (query.gradeLevel) filter.grade_level = query.gradeLevel;
      if (query.curriculum) filter.curriculum = query.curriculum;
      if (query.academicTerm) {
        andConditions.push({ $or: this.buildAcademicTermOrFilter(query.academicTerm) });
      }
    }

    if (andConditions.length > 0) {
      filter.$and = andConditions;
    }

    const queryBuilder = AssessmentModel.find(filter)
      .populate('unit_package_id', 'title_ar title_en order_index')
      .populate('lecture_id', 'lecture_title_ar lecture_title_en order_index')
      .sort({ createdAt: -1 });

    if (!isSuperAdmin) {
      queryBuilder.select(STUDENT_SAFE_ASSESSMENT_PROJECTION);
      return (await queryBuilder.lean()) as any;
    }

    queryBuilder.select(ADMIN_FULL_ASSESSMENT_PROJECTION);
    const assessmentDocs = await queryBuilder.lean();
    if (assessmentDocs.length === 0) return [];

    const assessmentIds = assessmentDocs.map((a: any) => a._id);
    const counts = await SubmissionModel.aggregate([
      { $match: { assessment_id: { $in: assessmentIds } } },
      { $group: { _id: '$assessment_id', count: { $sum: 1 } } }
    ]);
    const countMap = new Map(counts.map((c: any) => [c._id.toString(), c.count]));

    return assessmentDocs.map((a: any) => ({
      ...a,
      submissions_count: countMap.get(a._id.toString()) || 0
    })) as any;
  }

  /**
   * Fetches single assessment by ID with answer key protection and grade isolation.
   */
  public async getAssessmentById(
    id: string,
    isSuperAdmin = false,
    studentId?: string
  ): Promise<any> {
    const queryBuilder = AssessmentModel.findById(id).select(
      isSuperAdmin ? ADMIN_FULL_ASSESSMENT_PROJECTION : STUDENT_SAFE_ASSESSMENT_PROJECTION
    );

    const assessment = await queryBuilder.lean();
    if (!assessment) {
      throw new AppError('Assessment not found', 404, ERROR_CODES.ASSESSMENT_NOT_FOUND_404);
    }

    if (studentId && !isSuperAdmin && !assessment.is_placement_test) {
      const student = await UserModel.findById(studentId).select('grade_level curriculum');
      await assertStudentTrackCompatibleOrSubscribed({
        student,
        studentId,
        targetCurriculum: assessment.curriculum,
        targetGradeLevel: assessment.grade_level,
        unitPackageId: assessment.unit_package_id,
        allowActiveSubscriptionBypass: true,
        errorMessage: 'عذراً، هذا الاختبار مخصص لصف دراسي آخر فقط ولا يمكنك الوصول إليه.'
      });
    }

    return assessment as any;
  }

  /**
   * Retrieves full submission feedback for student, parent, or super admin.
   */
  public async getSubmissionFeedback(userId: string, userRole: string, id: string) {
    let submission: any = null;

    if (Types.ObjectId.isValid(id)) {
      submission = await SubmissionModel.findById(id)
        .populate('assessment_id')
        .populate('unit_package_id', 'title_ar title_en');
    }

    if (!submission && Types.ObjectId.isValid(id)) {
      submission = await SubmissionModel.findOne({
        student_id: new Types.ObjectId(userId),
        assessment_id: new Types.ObjectId(id)
      })
        .sort({ attempt_number: -1, createdAt: -1 })
        .populate('assessment_id')
        .populate('unit_package_id', 'title_ar title_en');
    }

    if (!submission) {
      throw new AppError('Submission not found', 404, ERROR_CODES.NOT_FOUND_404);
    }

    await this.assertFeedbackAccess(userId, userRole, submission);

    const assessment = submission.assessment_id;
    const unitPackage = submission.unit_package_id;

    if (submission.sync_queue_status === 'IN_PROGRESS') {
      const expiredUpdate = resolveExpiredSubmissionUpdate(submission, assessment, new Date());
      if (expiredUpdate) {
        Object.assign(submission, expiredUpdate);
        try {
          if (typeof submission.save === 'function') {
            await submission.save();
          }
        } catch {
          // Non-fatal fallback
        }
      } else if (userRole !== ROLES.SUPER_ADMIN) {
        throw new AppError(
          'هذه المحاولة ما زالت قيد الحل. يرجى استكمال الاختبار وتسليمه أولاً.',
          400,
          ERROR_CODES.BAD_REQUEST_400
        );
      }
    }

    const totalPoints = assessment ? assessment.total_points : 0;
    const isPublished = submission.result_visibility === 'PUBLISHED_TO_STUDENT_AND_PARENT';
    const scorePercentage =
      totalPoints > 0 && isPublished
        ? Math.round((submission.final_total_score / totalPoints) * 100)
        : null;
    const hasEssayQuestions =
      !!assessment?.has_essay_questions ||
      (submission.uploaded_solution_imgs && submission.uploaded_solution_imgs.length > 0);

    // 3-Day Review Window Policy for Essay Quizzes
    const REVIEW_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
    let isReviewExpired = false;
    let reviewExpiresAt: Date | null = null;

    if (hasEssayQuestions && isPublished) {
      const referenceTime =
        submission.graded_at || submission.client_submitted_at || submission.createdAt;
      if (referenceTime) {
        reviewExpiresAt = new Date(new Date(referenceTime).getTime() + REVIEW_WINDOW_MS);
        if (Date.now() > reviewExpiresAt.getTime() && userRole === ROLES.STUDENT) {
          isReviewExpired = true;
        }
      }
    }

    const fullAssessment = assessment?._id
      ? await AssessmentModel.findById(assessment._id).select(FEEDBACK_ANSWER_KEY_PROJECTION).lean()
      : null;
    const questions = fullAssessment?.questions || [];
    const questionMap = new Map(
      questions
        .filter((q: any) => q?._id)
        .map((q: any) => [q._id.toString(), q])
    );

    const mcqAnswersMap = new Map<string, any>(
      (submission.mcq_answers || [])
        .filter((a: any) => a?.question_id)
        .map((a: any) => [a.question_id.toString(), a])
    );
    const textAnswersMap = new Map<string, any>(
      (submission.text_answers || [])
        .filter((a: any) => a?.question_id)
        .map((a: any) => [a.question_id.toString(), a])
    );
    const essayAnswersMap = new Map<string, any>(
      (submission.essay_answers || [])
        .filter((a: any) => a?.question_id)
        .map((a: any) => [a.question_id.toString(), a])
    );

    const mistakeCases = buildSubmissionMistakeCases({
      questions,
      submission,
      isPublished,
      mode: 'feedback',
      mcqAnswersMap,
      textAnswersMap,
      questionMap
    });
    const questionsReview = this.buildFeedbackQuestionReview({
      questions,
      submission,
      isPublished,
      mcqAnswersMap,
      textAnswersMap,
      essayAnswersMap
    });

    const essaySolutionImages: ISolutionImageResponseDto[] = (
      submission.uploaded_solution_imgs || []
    ).map((img: any) => toSolutionImageResponseDto(img));

    const completedAttemptsCount = assessment
      ? await SubmissionModel.countDocuments({
          student_id: submission.student_id,
          assessment_id: assessment._id,
          sync_queue_status: 'SYNCED_ONLINE'
        })
      : 1;
    const maxAttempts = assessment?.max_attempts || 1;
    const canRetake = assessment ? completedAttemptsCount < maxAttempts : false;

    return {
      submissionId: submission._id.toString(),
      assessmentId: assessment ? assessment._id.toString() : '',
      unitId: unitPackage
        ? unitPackage._id.toString()
        : assessment?.unit_package_id
          ? assessment.unit_package_id.toString()
          : '',
      maxAttempts,
      completedAttemptsCount,
      canRetake,
      assessmentTitleAr: assessment ? assessment.title_ar || 'تقييم تدريبي' : 'تقييم تدريبي',
      assessmentTitleEn: resolveSafeEnglishTitle(
        assessment?.title_en,
        assessment?.title_ar,
        'Assessment'
      ),
      unitTitleAr: unitPackage ? unitPackage.title_ar || 'الوحدة الدراسية' : 'الوحدة الدراسية',
      unitTitleEn: unitPackage
        ? resolveSafeEnglishTitle(unitPackage.title_en, unitPackage.title_ar, 'Course Unit')
        : 'Course Unit',
      resultVisibility: submission.result_visibility,
      mcqAutoScore: isPublished ? submission.mcq_auto_score : null,
      essayManualScore: isPublished ? submission.essay_manual_score : null,
      finalTotalScore: isPublished ? submission.final_total_score : null,
      maxScore: totalPoints,
      scorePercentage,
      gradedAt: submission.graded_at
        ? submission.graded_at.toISOString()
        : submission.createdAt
          ? submission.createdAt.toISOString()
          : '',
      teacherFeedbackNotes: submission.teacher_feedback_notes || '',
      hasEssayQuestions,
      isReviewExpired,
      reviewExpiresAt: reviewExpiresAt ? reviewExpiresAt.toISOString() : null,
      customMistakeCases: isReviewExpired ? [] : mistakeCases,
      questionsReview: isReviewExpired ? [] : questionsReview,
      essaySolutionImages: isReviewExpired ? [] : essaySolutionImages
    };
  }

  /**
   * Retrieves all completed / in-progress submissions for the authenticated student.
   */
  public async getMySubmissions(studentId: string) {
    const submissions = await SubmissionModel.find({
      student_id: new Types.ObjectId(studentId),
      sync_queue_status: { $in: ['SYNCED_ONLINE', 'IN_PROGRESS'] }
    })
      .populate('assessment_id')
      .populate('unit_package_id', 'title_ar title_en')
      .sort({ createdAt: -1 })
      .lean();

    const now = new Date();
    for (const sub of submissions as any[]) {
      const expiredUpdate = resolveExpiredSubmissionUpdate(sub, sub.assessment_id, now);
      if (expiredUpdate) {
        Object.assign(sub, expiredUpdate);
        try {
          if (mongoose.connection.readyState === 1 && typeof SubmissionModel.updateOne === 'function') {
            await SubmissionModel.updateOne({ _id: sub._id }, { $set: expiredUpdate });
          }
        } catch {
          // Non-fatal in unit tests or transient errors
        }
      }
    }

    return submissions.map((sub: any) => mapStudentSubmissionSummary(sub));
  }

  private buildAcademicTermOrFilter(academicTerm: string) {
    return [
      { academic_term: academicTerm },
      { academic_term: { $exists: false } },
      { academic_term: null },
      { academic_term: 'ALL_TERMS' }
    ];
  }

  private async assertFeedbackAccess(
    userId: string,
    userRole: string,
    submission: any
  ): Promise<void> {
    if (userRole === ROLES.STUDENT && submission.student_id.toString() !== userId) {
      throw new AppError('Unauthorized to view this submission', 403, ERROR_CODES.FORBIDDEN_403);
    }
    if (userRole === ROLES.PARENT) {
      const studentUser = await UserModel.findById(submission.student_id).lean();
      const authorized = await isParentAuthorizedForStudent(userId, studentUser as any);
      if (!authorized) {
        throw new AppError(
          'Unauthorized to view this child submission',
          403,
          ERROR_CODES.FORBIDDEN_403
        );
      }
    }
  }

  private buildFeedbackQuestionReview(params: {
    questions: any[];
    submission: any;
    isPublished: boolean;
    mcqAnswersMap: Map<string, any>;
    textAnswersMap: Map<string, any>;
    essayAnswersMap: Map<string, any>;
  }): IQuestionReviewResponseDto[] {
    const { questions, submission, isPublished, mcqAnswersMap, textAnswersMap, essayAnswersMap } =
      params;

    const totalEssayQuestions = questions.filter(
      (x: any) => x.question_type === 'ESSAY_PHOTO' || x.question_type === 'ESSAY'
    ).length;
    const hasAnyTaggedUploadedImg = (submission.uploaded_solution_imgs || []).some((img: any) =>
      Boolean(img.question_id)
    );

    return questions.map((q: any, idx: number) => {
      const qIdStr = q._id.toString();
      const isMcq = q.question_type === 'MCQ';
      const isInputText = q.question_type === 'INPUT_TEXT';
      const isEssay = q.question_type === 'ESSAY_PHOTO' || q.question_type === 'ESSAY';

      const mcqAns: any = isMcq ? mcqAnswersMap.get(qIdStr) : null;
      const textAns: any = isInputText ? textAnswersMap.get(qIdStr) : null;
      let essayAns: any = isEssay ? essayAnswersMap.get(qIdStr) : null;
      if (!essayAns && isEssay && totalEssayQuestions === 1 && submission.essay_answers?.length === 1) {
        essayAns = submission.essay_answers[0];
      }

      let isCorrect: boolean | null | undefined = undefined;
      let pointsEarned: number | null | undefined = undefined;

      if (!isPublished) {
        isCorrect = null;
        pointsEarned = null;
      } else if (isMcq || isInputText) {
        isCorrect = isMcq ? Boolean(mcqAns?.is_correct) : Boolean(textAns?.is_correct);
        pointsEarned = isCorrect ? Number(q.points) || 1 : 0;
      } else if (isEssay) {
        if (essayAns) {
          pointsEarned = Math.round((Number(essayAns.points_earned) || 0) * 100) / 100;
          isCorrect = pointsEarned > 0;
        } else if (
          submission.essay_manual_score !== undefined &&
          submission.essay_manual_score !== null &&
          totalEssayQuestions > 0
        ) {
          pointsEarned =
            Math.round((Number(submission.essay_manual_score) / totalEssayQuestions) * 100) / 100;
          isCorrect = pointsEarned > 0;
        }
      }

      const selectedIdx = mcqAns ? mcqAns.selected_option_index : null;
      const selectedText = isMcq
        ? (selectedIdx !== null && selectedIdx !== undefined && q.options?.[selectedIdx]
            ? q.options[selectedIdx]
            : 'لم تتم الإجابة')
        : isInputText
          ? textAns?.text_answer || (isPublished ? 'لم تتم الإجابة' : '')
          : '';

      const correctText = isPublished
        ? (isMcq && q.correct_option_index !== undefined && q.options?.[q.correct_option_index]
            ? q.options[q.correct_option_index]
            : isInputText && q.accepted_answers?.length
              ? q.accepted_answers.join(' / ')
              : isInputText && q.model_answer_text
                ? q.model_answer_text
                : '')
        : '';

      const customNote = (submission.custom_mistake_cases || []).find(
        (c: any) => c.question_id && c.question_id.toString() === qIdStr
      );

      const questionSolutionImages: ISolutionImageResponseDto[] = (submission.uploaded_solution_imgs || [])
        .filter((img: any) =>
          img.question_id
            ? img.question_id.toString() === qIdStr
            : !hasAnyTaggedUploadedImg && totalEssayQuestions === 1 && isEssay
        )
        .map((img: any) => toSolutionImageResponseDto(img, qIdStr));

      return {
        questionId: qIdStr,
        questionOrder: idx + 1,
        questionType: q.question_type,
        questionText: q.question_text || `السؤال رقم ${idx + 1}`,
        questionImageUrl: q.question_image_url || null,
        options: q.options || [],
        selectedOptionIndex: selectedIdx,
        studentTextAnswer: selectedText,
        correctOptionIndex: isPublished ? q.correct_option_index : undefined,
        correctAnswerText: correctText,
        isCorrect,
        points: Number(q.points) || 1,
        pointsEarned,
        youtubeSolutionUrl: isPublished
          ? q.youtube_solution_url || customNote?.youtube_solution_url || null
          : null,
        teacherNote: customNote ? customNote.error_note : essayAns?.teacher_note || null,
        acceptedAnswers: isPublished && isInputText ? q.accepted_answers || [] : undefined,
        studentSolutionImages: questionSolutionImages
      };
    });
  }
}

export const assessmentFeedbackQueryService = new AssessmentFeedbackQueryService();
