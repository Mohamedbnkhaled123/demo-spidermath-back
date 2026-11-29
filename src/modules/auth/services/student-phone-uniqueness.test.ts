import assert from 'assert';
import { StudentParentAuthService } from './student-parent-auth.service';
import { UserModel } from '../../../models/user.model';
import { CounterModel } from '../../../models/counter.model';
import { CmsConfigModel } from '../../../models/cms-config.model';
import { PlacementAttemptModel } from '../../../models/placement-attempt.model';
import { ROLES } from '../../../common/constants/roles.constant';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';

async function runTests() {
  console.log('Running Student Phone Uniqueness Security Tests...');

  const authService = new StudentParentAuthService();
  const originalUserFind = UserModel.find;
  const originalUserFindOne = UserModel.findOne;
  const originalUserFindById = UserModel.findById;
  const originalUserCreate = UserModel.create;
  const originalCounterFindByIdAndUpdate = CounterModel.findByIdAndUpdate;
  const originalCmsFindOne = CmsConfigModel.findOne;
  const originalPlacementUpdateMany = PlacementAttemptModel.updateMany;

  try {
    let seq = 1000;
    let counterCalls = 0;

    const studentsStore: any[] = [
      {
        _id: '507f1f77bcf86cd799439001',
        role: ROLES.STUDENT,
        student_code: 'HA1001',
        full_name: 'طالب مسجل مسبقا',
        phone: '01012345678',
        parent_phone: '01199887766',
        country: 'EG',
        curriculum: 'EGYPTIAN',
        grade_level: 'SEC_3',
        academic_term: 'TERM_1',
        approved_devices: [{ device_uuid: 'dev-1', device_type: 'Desktop', browser_info: 'Chrome', approved_at: new Date() }],
        is_profile_completed: true,
        ui_preferences: { lang: 'ar', theme: 'dark' }
      },
      {
        _id: '507f1f77bcf86cd799439002',
        role: ROLES.STUDENT,
        student_code: 'HA1002',
        full_name: 'طالب خليجي مسجل',
        phone: '0501234567',
        parent_phone: '0557654321',
        country: 'SA',
        curriculum: 'GULF',
        grade_level: 'GRADE_12',
        academic_term: 'TERM_1',
        approved_devices: [{ device_uuid: 'dev-2', device_type: 'Desktop', browser_info: 'Chrome', approved_at: new Date() }],
        is_profile_completed: true,
        ui_preferences: { lang: 'ar', theme: 'dark' }
      },
      {
        _id: '507f1f77bcf86cd799439003',
        role: ROLES.STUDENT,
        student_code: undefined,
        full_name: 'طالب جوجل غير مكتمل',
        email: 'google.pending@spidermath.edu',
        phone: undefined,
        parent_phone: undefined,
        country: 'EG',
        approved_devices: [{ device_uuid: 'dev-3', device_type: 'Desktop', browser_info: 'Chrome', approved_at: new Date() }],
        is_profile_completed: false,
        ui_preferences: { lang: 'ar', theme: 'dark' },
        save: async function () {
          return this;
        }
      },
      {
        _id: '507f1f77bcf86cd799439004',
        role: ROLES.STUDENT,
        student_code: 'HA1004',
        full_name: 'طالب التحديث',
        phone: '01233445566',
        parent_phone: '01199887766',
        country: 'EG',
        approved_devices: [{ device_uuid: 'dev-4', device_type: 'Desktop', browser_info: 'Chrome', approved_at: new Date() }],
        is_profile_completed: true,
        ui_preferences: { lang: 'ar', theme: 'dark' },
        save: async function () {
          return this;
        }
      }
    ];

    (UserModel as any).find = (query: any) => {
      const variants: string[] = query?.phone?.$in || [];
      const excludedId = query?._id?.$ne?.toString();
      const matched = studentsStore.filter((u) => {
        if (query?.role && u.role !== query.role) return false;
        if (excludedId && u._id.toString() === excludedId) return false;
        return typeof u.phone === 'string' && variants.includes(u.phone);
      });
      return {
        select: () => ({
          lean: async () => matched.map((m) => ({ _id: m._id, phone: m.phone, country: m.country }))
        })
      };
    };

    (UserModel as any).findOne = () => ({
      select: () => ({
        lean: async () => null
      })
    });
    (UserModel as any).findById = async (id: string) =>
      studentsStore.find((u) => u._id.toString() === id.toString()) || null;

    (UserModel as any).create = async (doc: any) => {
      const created = {
        ...doc,
        _id: `507f1f77bcf86cd7994399${studentsStore.length + 1}`,
        ui_preferences: { lang: 'ar', theme: 'dark' }
      };
      studentsStore.push(created);
      return created;
    };

    (CounterModel as any).findByIdAndUpdate = async () => {
      counterCalls++;
      seq++;
      return { _id: 'student_ha_code', seq };
    };

    (CmsConfigModel as any).findOne = () => ({
      select: () => ({
        lean: async () => ({ active_academic_term: 'TERM_1' })
      })
    });

    (PlacementAttemptModel as any).updateMany = async () => ({ modifiedCount: 0 });

    // 1. Direct registration with an already-registered Egyptian local phone must fail BEFORE allocating HA code
    await assert.rejects(
      async () =>
        authService.registerStudentDirect({
          fullName: 'محاولة مكررة محلي',
          phone: '01012345678',
          parentPhone: '01511223344',
          curriculum: 'EGYPTIAN',
          gradeLevel: 'SEC_3',
          academicTerm: 'TERM_1',
          country: 'EG',
          governorate: 'CAIRO',
          deviceUuid: 'dev-dup-1',
          deviceType: 'Desktop',
          browserInfo: 'Chrome'
        }),
      (err: any) => err?.statusCode === 409 && err?.errorCode === ERROR_CODES.PHONE_ALREADY_REGISTERED_409
    );
    assert.strictEqual(counterCalls, 0, 'Duplicate local phone must reject before generating HA code');

    // 2. Direct registration with +20 formatted variant of same phone must also fail
    await assert.rejects(
      async () =>
        authService.registerStudentDirect({
          fullName: 'محاولة مكررة دولي',
          phone: '+201012345678',
          parentPhone: '01511223344',
          curriculum: 'EGYPTIAN',
          gradeLevel: 'SEC_3',
          academicTerm: 'TERM_1',
          country: 'EG',
          governorate: 'CAIRO',
          deviceUuid: 'dev-dup-2',
          deviceType: 'Desktop',
          browserInfo: 'Chrome'
        }),
      (err: any) => err?.statusCode === 409 && err?.errorCode === ERROR_CODES.PHONE_ALREADY_REGISTERED_409
    );
    assert.strictEqual(counterCalls, 0, 'Duplicate +20 phone variant must reject before generating HA code');

    // 3. Gulf +966 variant of existing 050... Saudi student phone must also fail
    await assert.rejects(
      async () =>
        authService.registerStudentDirect({
          fullName: 'محاولة خليجية مكررة',
          phone: '+966501234567',
          parentPhone: '0559998877',
          curriculum: 'GULF',
          gradeLevel: 'GRADE_12',
          academicTerm: 'TERM_1',
          country: 'SA',
          deviceUuid: 'dev-dup-3',
          deviceType: 'Desktop',
          browserInfo: 'Chrome'
        }),
      (err: any) => err?.statusCode === 409 && err?.errorCode === ERROR_CODES.PHONE_ALREADY_REGISTERED_409
    );
    assert.strictEqual(counterCalls, 0, 'Duplicate +966 phone variant must reject before generating HA code');

    // 4. Completing profile via Google using an already-registered student phone must fail BEFORE allocating HA code
    await assert.rejects(
      async () =>
        authService.completeStudentProfile('507f1f77bcf86cd799439003', {
          fullName: 'طالب جوجل مكرر',
          phone: '201012345678',
          parentPhone: '01511223344',
          curriculum: 'EGYPTIAN',
          gradeLevel: 'SEC_3',
          academicTerm: 'TERM_1',
          country: 'EG',
          governorate: 'GIZA'
        }),
      (err: any) => err?.statusCode === 409 && err?.errorCode === ERROR_CODES.PHONE_ALREADY_REGISTERED_409
    );
    assert.strictEqual(counterCalls, 0, 'Duplicate phone in completeStudentProfile must reject before generating HA code');

    // 5. Updating student profile to another student's phone must fail
    await assert.rejects(
      async () =>
        authService.updateStudentProfile('507f1f77bcf86cd799439004', {
          phone: '+201012345678'
        }),
      (err: any) => err?.statusCode === 409 && err?.errorCode === ERROR_CODES.PHONE_ALREADY_REGISTERED_409
    );

    // 6. Updating own profile keeping own phone (different format) must succeed
    const selfUpdate = await authService.updateStudentProfile('507f1f77bcf86cd799439004', {
      phone: '+201233445566'
    });
    assert.ok(selfUpdate.user, 'Student keeping own phone should update cleanly');

    // 7. Brand-new unique student phone succeeds even if sibling shares parent_phone (01199887766)
    const freshReg = await authService.registerStudentDirect({
      fullName: 'شقيق جديد',
      phone: '01599887755',
      parentPhone: '01199887766',
      curriculum: 'EGYPTIAN',
      gradeLevel: 'SEC_3',
      academicTerm: 'TERM_1',
      country: 'EG',
      governorate: 'CAIRO',
      deviceUuid: 'dev-fresh-1',
      deviceType: 'Desktop',
      browserInfo: 'Chrome'
    });
    assert.strictEqual(counterCalls, 1, 'Unique student phone should generate exactly one HA code');
    assert.strictEqual(freshReg.studentCode, 'HA1001');

    console.log('All Student Phone Uniqueness Security Tests passed!');
  } finally {
    (UserModel as any).find = originalUserFind;
    (UserModel as any).findOne = originalUserFindOne;
    (UserModel as any).findById = originalUserFindById;
    (UserModel as any).create = originalUserCreate;
    (CounterModel as any).findByIdAndUpdate = originalCounterFindByIdAndUpdate;
    (CmsConfigModel as any).findOne = originalCmsFindOne;
    (PlacementAttemptModel as any).updateMany = originalPlacementUpdateMany;
  }
}

runTests().catch((err) => {
  console.error('Student Phone Uniqueness Security Tests FAILED:', err);
  process.exit(1);
});
