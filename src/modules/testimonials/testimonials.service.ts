import { Types } from 'mongoose';
import { TestimonialModel } from '../../models/testimonial.model';
import { UserModel } from '../../models/user.model';
import { AppError } from '../../common/utils/app-error.util';
import { ERROR_CODES } from '../../common/constants/error-codes.constant';
import { ROLES } from '../../common/constants/roles.constant';
import {
  CurriculumType,
  GradeLevelType,
  formatArabicStudentStage
} from '../../common/constants/curriculum-hierarchy.constant';

export class TestimonialsService {
  public async getApprovedTestimonials() {
    const testimonials = await TestimonialModel.find({ is_approved: true })
      .sort({ approved_at: -1, createdAt: -1 })
      .limit(30)
      .lean();

    return testimonials.map((t) => ({
      id: t._id.toString(),
      authorName: t.author_name,
      authorRole: t.author_role,
      curriculum: t.curriculum,
      gradeLevel: t.grade_level,
      studentStage: t.student_stage,
      studentGrade: t.student_grade || '',
      reviewText: t.review_text,
      rating: t.rating || 5,
      createdAt: t.createdAt
    }));
  }

  public async submitTestimonial(user: any, body: Record<string, any>) {
    if (!user) {
      throw new AppError('Authentication required', 401, ERROR_CODES.UNAUTHORIZED_401);
    }

    const role = user.role;
    if (role !== ROLES.STUDENT && role !== ROLES.PARENT) {
      throw new AppError(
        'Only registered students and parents can submit testimonials',
        403,
        ERROR_CODES.FORBIDDEN_403
      );
    }

    const { review_text, reviewText, rating } = body;
    const text = (review_text || reviewText || '').trim();
    if (!text || text.length < 5) {
      throw new AppError(
        'يرجى كتابة رأيك بشكل واضح (5 أحرف على الأقل)',
        400,
        ERROR_CODES.VALIDATION_ERROR_400
      );
    }
    if (text.length > 1000) {
      throw new AppError(
        'نص الرأي لا يمكن أن يتجاوز 1000 حرف',
        400,
        ERROR_CODES.VALIDATION_ERROR_400
      );
    }

    const numRating = Math.min(5, Math.max(1, Number(rating) || 5));

    let curriculum: CurriculumType = user.curriculum || 'EGYPTIAN';
    let gradeLevel: GradeLevelType = user.grade_level || 'SEC_1';

    if (role === ROLES.PARENT && Array.isArray(user.linked_children) && user.linked_children.length > 0) {
      const child = await UserModel.findById(user.linked_children[0])
        .select('curriculum grade_level full_name')
        .lean();
      if (child) {
        curriculum = child.curriculum || curriculum;
        gradeLevel = child.grade_level || gradeLevel;
      }
    }

    const studentStage = formatArabicStudentStage(curriculum, gradeLevel);
    const authorName = user.full_name || (role === ROLES.PARENT ? 'ولي أمر طالب' : 'طالب');

    await TestimonialModel.create({
      user_id: new Types.ObjectId(user.id || user._id),
      author_name: authorName,
      author_role: role,
      curriculum,
      grade_level: gradeLevel,
      student_stage: studentStage,
      student_grade: '',
      review_text: text,
      rating: numRating,
      is_approved: false,
      status: 'PENDING'
    });

    return {
      submitted: true,
      message: 'تم استلام رأيك بنجاح ونعتز بمشاركتك القيمة دائماً.'
    };
  }

  public async getAllTestimonialsAdmin() {
    const testimonials = await TestimonialModel.find()
      .sort({ createdAt: -1 })
      .populate('user_id', 'full_name email phone student_code')
      .lean();

    return testimonials.map((t: any) => ({
      id: t._id.toString(),
      userId: t.user_id?._id?.toString() || (t.user_id?.toString() ?? ''),
      authorName: t.author_name,
      authorRole: t.author_role,
      curriculum: t.curriculum,
      gradeLevel: t.grade_level,
      studentStage: t.student_stage,
      studentGrade: t.student_grade || '',
      reviewText: t.review_text,
      rating: t.rating,
      isApproved: !!t.is_approved,
      status: t.status,
      approvedAt: t.approved_at,
      createdAt: t.createdAt,
      userPhone: t.user_id?.phone || '',
      userEmail: t.user_id?.email || '',
      studentCode: t.user_id?.student_code || ''
    }));
  }

  public async updateTestimonialAdmin(id: string | undefined, body: Record<string, any>) {
    const {
      is_approved,
      isApproved,
      status,
      student_grade,
      studentGrade,
      review_text,
      reviewText,
      author_name,
      authorName,
      student_stage,
      studentStage
    } = body;

    const testimonial = await TestimonialModel.findById(id);
    if (!testimonial) {
      throw new AppError('Testimonial not found', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    if (is_approved !== undefined || isApproved !== undefined) {
      const approved = is_approved !== undefined ? !!is_approved : !!isApproved;
      testimonial.is_approved = approved;
      testimonial.status = approved ? 'APPROVED' : 'PENDING';
      testimonial.approved_at = approved ? new Date() : null;
    }

    if (status !== undefined) {
      testimonial.status = status;
      testimonial.is_approved = status === 'APPROVED';
      testimonial.approved_at = status === 'APPROVED' ? new Date() : null;
    }

    if (student_grade !== undefined || studentGrade !== undefined) {
      testimonial.student_grade = String((student_grade !== undefined ? student_grade : studentGrade) ?? '').trim();
    }

    if (student_stage !== undefined || studentStage !== undefined) {
      testimonial.student_stage = String((student_stage !== undefined ? student_stage : studentStage) ?? '').trim();
    }

    if (review_text !== undefined || reviewText !== undefined) {
      testimonial.review_text = String((review_text !== undefined ? review_text : reviewText) ?? '').trim();
    }

    if (author_name !== undefined || authorName !== undefined) {
      testimonial.author_name = String((author_name !== undefined ? author_name : authorName) ?? '').trim();
    }

    await testimonial.save();

    return {
      id: testimonial._id.toString(),
      isApproved: testimonial.is_approved,
      status: testimonial.status,
      studentGrade: testimonial.student_grade,
      reviewText: testimonial.review_text,
      authorName: testimonial.author_name,
      studentStage: testimonial.student_stage
    };
  }

  public async deleteTestimonialAdmin(id: string | undefined) {
    await TestimonialModel.findByIdAndDelete(id);
    return { deleted: true };
  }
}

export const testimonialsService = new TestimonialsService();
