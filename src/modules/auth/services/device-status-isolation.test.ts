import assert from 'assert';
import { authService } from './auth.service';
import { UserModel } from '../../../models/user.model';
import { ROLES } from '../../../common/constants/roles.constant';

/**
 * Verifies that polling /device-status for an unapproved student (e.g. HA1003) on a shared
 * browser never resolves to an older student (e.g. HA1001) whose approved_devices already
 * contains the same deviceUuid.
 */
async function runTests() {
  console.log('Running Device Status Student Isolation Tests...');

  const sharedDeviceUuid = 'browser-device-uuid-shared-1234567890';
  const ha1001Id = '507f1f77bcf86cd799439101';
  const ha1003Id = '507f1f77bcf86cd799439103';

  const ha1001Doc: any = {
    _id: ha1001Id,
    student_code: 'HA1001',
    full_name: 'Student One',
    email: 'ha1001@spidermath.com',
    role: ROLES.STUDENT,
    approved_devices: [
      {
        device_uuid: sharedDeviceUuid,
        device_type: 'Web Device',
        browser_info: 'Chrome',
        approved_at: new Date('2026-01-01T10:00:00Z')
      }
    ],
    pending_device_req: undefined,
    has_active_subscription: true
  };

  const ha1003Doc: any = {
    _id: ha1003Id,
    student_code: 'HA1003',
    full_name: 'Student Three',
    email: 'ha1003@spidermath.com',
    role: ROLES.STUDENT,
    approved_devices: [],
    pending_device_req: {
      device_uuid: sharedDeviceUuid,
      device_type: 'Web Device',
      browser_info: 'Chrome',
      requested_at: new Date('2026-11-22T14:00:00Z'),
      status: 'PENDING'
    },
    has_active_subscription: false
  };

  const users = [ha1001Doc, ha1003Doc];

  const matchesCondition = (user: any, query: any): boolean => {
    if (!query || typeof query !== 'object') return false;
    if (query.$or) {
      return query.$or.some((clause: any) => matchesCondition(user, clause));
    }
    if (query.student_code !== undefined && user.student_code !== query.student_code) {
      return false;
    }
    if (
      query['pending_device_req.device_uuid'] !== undefined &&
      user.pending_device_req?.device_uuid !== query['pending_device_req.device_uuid']
    ) {
      return false;
    }
    if (
      query['pending_device_req.status'] !== undefined &&
      user.pending_device_req?.status !== query['pending_device_req.status']
    ) {
      return false;
    }
    if (
      query['approved_devices.device_uuid'] !== undefined &&
      !(user.approved_devices || []).some(
        (d: any) => d.device_uuid === query['approved_devices.device_uuid']
      )
    ) {
      return false;
    }
    return true;
  };

  const makeQueryResult = (candidates: any[]) => {
    let list = [...candidates];
    const chain: any = {
      sort(sortSpec: Record<string, 1 | -1>) {
        if (sortSpec['pending_device_req.requested_at']) {
          const dir = sortSpec['pending_device_req.requested_at'];
          list.sort((a, b) => {
            const ta = new Date(a.pending_device_req?.requested_at || 0).getTime();
            const tb = new Date(b.pending_device_req?.requested_at || 0).getTime();
            return (ta - tb) * dir;
          });
        }
        return chain;
      },
      then(resolve: (val: any) => void, reject?: (err: any) => void) {
        return Promise.resolve(list[0] || null).then(resolve, reject);
      }
    };
    return chain;
  };

  const originalFindById = UserModel.findById;
  const originalFindOne = UserModel.findOne;

  try {
    (UserModel as any).findById = async (id: string) =>
      users.find((u) => u._id === id) || null;

    (UserModel as any).findOne = (query: any) =>
      makeQueryResult(users.filter((u) => matchesCondition(u, query)));

    // 1. Polling by explicit studentCode=HA1003 MUST stay PENDING and NEVER return HA1001
    const byCodeResult = await authService.checkDeviceStatusForTarget({
      studentCode: 'ha1003',
      deviceUuid: sharedDeviceUuid
    });
    assert.strictEqual(byCodeResult.isApproved, false);
    assert.strictEqual(byCodeResult.status, 'PENDING');
    assert.strictEqual((byCodeResult as any).user, undefined);

    // 2. Polling with explicit studentId=ha1003Id MUST override any stale authenticated HA1001 JWT
    const byIdWithStaleJwt = await authService.checkDeviceStatusForTarget({
      studentId: ha1003Id,
      authenticatedStudentId: ha1001Id,
      deviceUuid: sharedDeviceUuid
    });
    assert.strictEqual(byIdWithStaleJwt.isApproved, false);
    assert.strictEqual(byIdWithStaleJwt.status, 'PENDING');

    // 3. Legacy polling without studentId/studentCode MUST check PENDING requests before approved_devices
    const legacyFallbackResult = await authService.checkDeviceStatusForTarget({
      deviceUuid: sharedDeviceUuid
    });
    assert.strictEqual(legacyFallbackResult.isApproved, false);
    assert.strictEqual(legacyFallbackResult.status, 'PENDING');

    // 4. Non-existent explicit studentCode MUST throw 404 rather than leaking HA1001
    await assert.rejects(
      () =>
        authService.checkDeviceStatusForTarget({
          studentCode: 'HA9999',
          deviceUuid: sharedDeviceUuid
        }),
      (err: any) => err?.statusCode === 404
    );

    // 5. Once Admin approves HA1003, polling for HA1003 returns HA1003's session (not HA1001's)
    ha1003Doc.approved_devices.push({
      device_uuid: sharedDeviceUuid,
      device_type: 'Web Device',
      browser_info: 'Chrome',
      approved_at: new Date()
    });
    ha1003Doc.pending_device_req.status = 'APPROVED';

    const approvedResult = await authService.checkDeviceStatusForTarget({
      studentCode: 'HA1003',
      deviceUuid: sharedDeviceUuid
    });
    assert.strictEqual(approvedResult.isApproved, true);
    assert.strictEqual((approvedResult as any).user.student_ha_code, 'HA1003');
    assert.strictEqual((approvedResult as any).user._id, ha1003Id);

    console.log('ALL DEVICE STATUS STUDENT ISOLATION TESTS PASSED!');
  } finally {
    (UserModel as any).findById = originalFindById;
    (UserModel as any).findOne = originalFindOne;
  }
}

runTests().catch((err) => {
  console.error('Device status isolation test failed:', err);
  process.exit(1);
});
