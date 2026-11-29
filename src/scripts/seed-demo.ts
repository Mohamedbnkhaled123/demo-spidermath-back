import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import { demoAuthService, DEMO_STUDENT_CODE } from '../modules/auth/services/demo-auth.service';
import { UnitPackageModel } from '../models/unit-package.model';
import { LectureMaterialModel } from '../models/lecture-material.model';
import { AssessmentModel } from '../models/assessment.model';
import { SubscriptionModel } from '../models/subscription.model';
import { CmsConfigModel } from '../models/cms-config.model';
import { CryptoProxyService } from '../common/utils/crypto.util';

async function seedDemoDatabase() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is not configured in .env');
  }

  await mongoose.connect(uri);
  console.log('Connected to Demo MongoDB:', mongoose.connection.db?.databaseName);

  // 1. Ensure the 3 canonical demo accounts exist (Teacher, HA1001 Sec 1 Student, Linked Parent)
  const { admin, student, parent } = await demoAuthService.ensureDemoAccountsExist();
  console.log(`Demo accounts ready: Admin=${admin.email}, Student=${student.student_code}, Parent=${parent.phone}`);

  // 2. Ensure CMS Config exists
  const existingCms = await CmsConfigModel.findOne({});
  if (!existingCms) {
    await CmsConfigModel.create({
      active_academic_year: '2026 / 2027',
      active_academic_term: 'TERM_1',
      contact_channels: {
        support_whatsapp: '01012345678',
        subscription_whatsapp: '01012345678'
      }
    });
  }

  // 3. Seed Unit 1 (SUBSCRIBED for HA1001) — Algebra & Quadratic Equations (Sec 1, Term 1)
  let unit1 = await UnitPackageModel.findOne({ slug: 'demo-sec1-unit1-algebra' });
  if (!unit1) {
    unit1 = await UnitPackageModel.create({
      curriculum: 'EGYPTIAN',
      grade_level: 'SEC_1',
      academic_term: 'TERM_1',
      title_ar: 'الوحدة الأولى: الجبر وحل المعادلات التربيعية',
      title_en: 'Unit 1: Algebra & Quadratic Equations',
      slug: 'demo-sec1-unit1-algebra',
      description_ar: 'شرح شامل لحل المعادلات من الدرجة الثانية، الأعداد المركبة، وتحديد نوع جذري المعادلة التربيعية.',
      description_en: 'Comprehensive guide to quadratic equations, complex numbers, and discriminant analysis.',
      package_type: 'STUDY_UNIT',
      subject_branch: 'جبر',
      price_egp: 150,
      validity_days: 60,
      order_index: 1,
      is_published: true,
      lectures_count: 2,
      quizzes_count: 1
    });
  }

  // 4. Seed Unit 2 (LOCKED initially — so teacher can test activating/deactivating subscription!)
  let unit2 = await UnitPackageModel.findOne({ slug: 'demo-sec1-unit2-trigonometry' });
  if (!unit2) {
    unit2 = await UnitPackageModel.create({
      curriculum: 'EGYPTIAN',
      grade_level: 'SEC_1',
      academic_term: 'TERM_1',
      title_ar: 'الوحدة الثانية: حساب المثلثات والزوايا الموجهة',
      title_en: 'Unit 2: Trigonometry & Directed Angles',
      slug: 'demo-sec1-unit2-trigonometry',
      description_ar: 'الزاوية الموجهة، القياس الستيني والدائري، والدوال المثلثية للزوايا المنتسبة.',
      description_en: 'Directed angles, radian and degree measures, and trigonometric functions.',
      package_type: 'STUDY_UNIT',
      subject_branch: 'حساب مثلثات',
      price_egp: 150,
      validity_days: 60,
      order_index: 2,
      is_published: true,
      lectures_count: 2,
      quizzes_count: 1
    });
  }

  // 5. Seed Sample Lectures for Unit 1 & Unit 2
  const sampleYoutubeId = 'dQw4w9WgXcQ';
  let encryptedId = '';
  try {
    encryptedId = CryptoProxyService.encrypt(sampleYoutubeId);
  } catch {
    encryptedId = '';
  }

  const existingUnit1Lectures = await LectureMaterialModel.countDocuments({ unit_package_id: unit1._id });
  if (existingUnit1Lectures === 0) {
    await LectureMaterialModel.create([
      {
        unit_package_id: unit1._id,
        curriculum: 'EGYPTIAN',
        grade_level: 'SEC_1',
        academic_term: 'TERM_1',
        lecture_title_ar: 'المحاضرة الأولى: متطلبات قبلية وحل المعادلة التربيعية',
        lecture_title_en: 'Lecture 1: Solving Quadratic Equations',
        description: 'مراجعة سريعة وحل المعادلات التربيعية بالقانون العام والتمثيل البياني.',
        order_index: 1,
        youtube_video_id: sampleYoutubeId,
        youtube_encrypted_id: encryptedId || undefined,
        youtube_url: `https://www.youtube.com/watch?v=${sampleYoutubeId}`,
        video_duration_sec: 1200,
        completion_threshold_pct: 80,
        xp_reward_on_complete: 30,
        pdf_materials: [],
        is_free_trial: true,
        is_free: true,
        is_published: true
      },
      {
        unit_package_id: unit1._id,
        curriculum: 'EGYPTIAN',
        grade_level: 'SEC_1',
        academic_term: 'TERM_1',
        lecture_title_ar: 'المحاضرة الثانية: مقدمة في الأعداد المركبة',
        lecture_title_en: 'Lecture 2: Introduction to Complex Numbers',
        description: 'مفهوم العدد التخيلي ت والعمليات على الأعداد المركبة.',
        order_index: 2,
        youtube_video_id: sampleYoutubeId,
        youtube_encrypted_id: encryptedId || undefined,
        youtube_url: `https://www.youtube.com/watch?v=${sampleYoutubeId}`,
        video_duration_sec: 1500,
        completion_threshold_pct: 80,
        xp_reward_on_complete: 30,
        pdf_materials: [],
        is_free_trial: false,
        is_free: false,
        is_published: true
      }
    ]);
  }

  const existingUnit2Lectures = await LectureMaterialModel.countDocuments({ unit_package_id: unit2._id });
  if (existingUnit2Lectures === 0) {
    await LectureMaterialModel.create([
      {
        unit_package_id: unit2._id,
        curriculum: 'EGYPTIAN',
        grade_level: 'SEC_1',
        academic_term: 'TERM_1',
        lecture_title_ar: 'المحاضرة الأولى: الزاوية الموجهة في الوضع القياسي',
        lecture_title_en: 'Lecture 1: Directed Angles in Standard Position',
        description: 'القياس الموجب والسالب للزاوية الموجهة وتحديد الربع.',
        order_index: 1,
        youtube_video_id: sampleYoutubeId,
        youtube_encrypted_id: encryptedId || undefined,
        youtube_url: `https://www.youtube.com/watch?v=${sampleYoutubeId}`,
        video_duration_sec: 1100,
        completion_threshold_pct: 80,
        xp_reward_on_complete: 30,
        pdf_materials: [],
        is_free_trial: false,
        is_free: false,
        is_published: true
      },
      {
        unit_package_id: unit2._id,
        curriculum: 'EGYPTIAN',
        grade_level: 'SEC_1',
        academic_term: 'TERM_1',
        lecture_title_ar: 'المحاضرة الثانية: القياس الستيني والقياس الدائري',
        lecture_title_en: 'Lecture 2: Degree and Radian Measures',
        description: 'التحويل بين القياس الستيني والدائري وطول القوس.',
        order_index: 2,
        youtube_video_id: sampleYoutubeId,
        youtube_encrypted_id: encryptedId || undefined,
        youtube_url: `https://www.youtube.com/watch?v=${sampleYoutubeId}`,
        video_duration_sec: 1350,
        completion_threshold_pct: 80,
        xp_reward_on_complete: 30,
        pdf_materials: [],
        is_free_trial: false,
        is_free: false,
        is_published: true
      }
    ]);
  }

  // 6. Seed Interactive Quizzes (Unit 1 has MCQ + INPUT_TEXT + ESSAY_PHOTO for full grading demo!)
  const existingUnit1Quiz = await AssessmentModel.findOne({ unit_package_id: unit1._id });
  if (!existingUnit1Quiz) {
    await AssessmentModel.create({
      unit_package_id: unit1._id,
      curriculum: 'EGYPTIAN',
      grade_level: 'SEC_1',
      academic_term: 'TERM_1',
      title_ar: 'تقييم الوحدة الأولى: المعادلات التربيعية والأعداد المركبة',
      title_en: 'Unit 1 Quiz: Quadratic Equations & Complex Numbers',
      assessment_type: 'QUIZ',
      time_limit_minutes: 25,
      pass_percentage: 60,
      min_expected_solve_sec: 20,
      max_attempts: 3,
      graph_calculator: 'DESMOS',
      has_essay_questions: true,
      requires_teacher_review: true,
      total_points: 10,
      xp_reward: 50,
      is_free: false,
      is_published: true,
      questions: [
        {
          question_type: 'MCQ',
          question_text: 'مجموعة حل المعادلة $x^2 - 5x + 6 = 0$ في $\\mathbb{R}$ هي:',
          options: ['{2, 3}', '{-2, -3}', '{1, 6}', '{-1, 6}'],
          correct_option_index: 0,
          points: 2
        },
        {
          question_type: 'MCQ',
          question_text: 'أبسط صورة للعدد التخيلي $i^{42}$ هي:',
          options: ['1', '-1', 'i', '-i'],
          correct_option_index: 1,
          points: 2
        },
        {
          question_type: 'INPUT_TEXT',
          question_text: 'أوجد قيمة المميز للمعادلة $x^2 - 4x + 4 = 0$ (اكتب الرقم فقط):',
          options: [],
          accepted_answers: ['0', '٠'],
          model_answer_text: '0',
          points: 2
        },
        {
          question_type: 'ESSAY_PHOTO',
          question_text: 'سؤال مقالي: أوجد بالخطوات مجموعة حل المعادلة $x^2 - 2x + 5 = 0$ في مجموعة الأعداد المركبة $\\mathbb{C}$ ثم ارفع صورة الحل.',
          options: [],
          model_answer_text: 'x = 1 ± 2i',
          points: 4
        }
      ]
    });
  }

  const existingUnit2Quiz = await AssessmentModel.findOne({ unit_package_id: unit2._id });
  if (!existingUnit2Quiz) {
    await AssessmentModel.create({
      unit_package_id: unit2._id,
      curriculum: 'EGYPTIAN',
      grade_level: 'SEC_1',
      academic_term: 'TERM_1',
      title_ar: 'تقييم الوحدة الثانية: الزوايا الموجهة والقياس الدائري',
      title_en: 'Unit 2 Quiz: Directed Angles & Radians',
      assessment_type: 'QUIZ',
      time_limit_minutes: 20,
      pass_percentage: 60,
      min_expected_solve_sec: 15,
      max_attempts: 3,
      graph_calculator: 'DESMOS',
      has_essay_questions: false,
      requires_teacher_review: false,
      total_points: 6,
      xp_reward: 40,
      is_free: false,
      is_published: true,
      questions: [
        {
          question_type: 'MCQ',
          question_text: 'الزاوية التي قياسها $120^\\circ$ تقع في الربع:',
          options: ['الأول', 'الثاني', 'الثالث', 'الرابع'],
          correct_option_index: 1,
          points: 3
        },
        {
          question_type: 'MCQ',
          question_text: 'القياس الدائري للزاوية $180^\\circ$ يساوي:',
          options: ['$\\frac{\\pi}{2}$', '$\\pi$', '$2\\pi$', '$\\frac{\\pi}{4}$'],
          correct_option_index: 1,
          points: 3
        }
      ]
    });
  }

  // 7. Activate subscription ONLY for Unit 1 (leaving Unit 2 locked so Teacher can test activating it!)
  const existingSub1 = await SubscriptionModel.findOne({
    student_id: student._id,
    unit_package_id: unit1._id
  });
  if (!existingSub1) {
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 90);
    await SubscriptionModel.create({
      student_id: student._id,
      student_code: DEMO_STUDENT_CODE,
      unit_package_id: unit1._id,
      curriculum: 'EGYPTIAN',
      grade_level: 'SEC_1',
      academic_term: 'TERM_1',
      subscription_status: 'ACTIVE',
      access_scope: 'FULL',
      price_paid_egp: 150,
      activated_by: admin._id,
      activated_at: new Date(),
      expires_at: expiresAt,
      expiry_warning_sent: false
    });
  }

  student.has_active_subscription = true;
  await student.save();

  console.log('Demo seed completed successfully (Unit 1 active, Unit 2 locked for teacher toggle demo).');
  await mongoose.disconnect();
}

seedDemoDatabase().catch((err) => {
  console.error('Demo seed failed:', err);
  process.exit(1);
});
