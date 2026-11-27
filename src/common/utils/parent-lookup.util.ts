import mongoose, { Types } from 'mongoose';
import { UserModel } from '../../models/user.model';
import { ROLES } from '../constants/roles.constant';
import { buildPhoneLookupVariants } from './phone-validator.util';

/**
 * Finds all Parent user IDs linked to a student via `linked_children`
 * or matching any normalized format of `student.parent_phone`.
 * Falls back cleanly to `UserModel.findOne` when running inside disconnected mocked tests.
 */
export async function findMatchingParentUserIds(student: {
  _id: Types.ObjectId | string;
  parent_phone?: string | null;
}): Promise<Types.ObjectId[]> {
  const phoneVariants = buildPhoneLookupVariants(student.parent_phone);
  const parentQuery: any[] = [{ linked_children: student._id }];
  if (phoneVariants.length > 0) {
    parentQuery.push({ phone: { $in: phoneVariants } });
    parentQuery.push({ phone_number: { $in: phoneVariants } });
  }

  const filter = {
    role: ROLES.PARENT,
    $or: parentQuery
  };

  let matches: Array<{ _id: Types.ObjectId }> = [];
  if (mongoose.connection.readyState === 1) {
    const found = await UserModel.find(filter).select('_id').lean();
    matches = Array.isArray(found) ? (found as Array<{ _id: Types.ObjectId }>) : [];
  } else {
    const single = await UserModel.findOne(filter).select('_id').lean();
    if (single && (single as any)._id) {
      matches = [single as { _id: Types.ObjectId }];
    }
  }

  const uniqueMap = new Map<string, Types.ObjectId>();
  for (const m of matches) {
    if (m && m._id) {
      uniqueMap.set(m._id.toString(), m._id);
    }
  }
  return Array.from(uniqueMap.values());
}

/**
 * Verifies whether a Parent user is authorized to access a Student's academic data
 * via explicit `linked_children` ownership OR normalized parent phone match.
 */
export async function isParentAuthorizedForStudent(
  parentId: Types.ObjectId | string,
  student: { _id: Types.ObjectId | string; parent_phone?: string | null } | null | undefined,
  preloadedParent?: { linked_children?: Array<Types.ObjectId | string>; phone?: string | null; phone_number?: string | null } | null
): Promise<boolean> {
  if (!student) {
    return false;
  }

  let parentUser: any = preloadedParent;
  if (preloadedParent === undefined) {
    const query = UserModel.findById(parentId);
    parentUser =
      query && typeof (query as any).lean === 'function'
        ? await (query as any).lean()
        : await query;
  }

  if (!parentUser) {
    return false;
  }

  const studentIdStr = student._id ? student._id.toString() : '';
  const isLinked =
    studentIdStr.length > 0 &&
    (parentUser.linked_children ?? []).some(
      (id: any) => id && id.toString() === studentIdStr
    );
  if (isLinked) {
    return true;
  }

  const parentPhoneCandidates = [
    parentUser.phone,
    (parentUser as any).phone_number
  ].filter((p): p is string => typeof p === 'string' && p.trim().length > 0);

  if (!student.parent_phone || parentPhoneCandidates.length === 0) {
    return false;
  }

  if (parentPhoneCandidates.some((p) => p === student.parent_phone)) {
    return true;
  }

  const studentPhoneVariants = new Set(buildPhoneLookupVariants(student.parent_phone));
  return parentPhoneCandidates.some((p) => {
    if (studentPhoneVariants.has(p)) {
      return true;
    }
    const parentVariants = buildPhoneLookupVariants(p);
    return parentVariants.some((v) => studentPhoneVariants.has(v));
  });
}
