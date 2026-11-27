import mongoose, { Types } from 'mongoose';
import { UserModel } from '../../models/user.model';
import { ROLES } from '../constants/roles.constant';

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;

let cachedSuperAdminId: Types.ObjectId | null = null;
let cachedSuperAdminExpiresAt = 0;

/**
 * Resolves the Super Admin ObjectId with an in-memory TTL cache in connected runtime environments.
 * Bypasses caching when disconnected (unit/mock tests) so test doubles always take effect immediately.
 */
export async function getSuperAdminId(ttlMs = DEFAULT_CACHE_TTL_MS): Promise<Types.ObjectId | null> {
  const isConnected = mongoose.connection.readyState === 1;
  const now = Date.now();

  if (isConnected && cachedSuperAdminId && now < cachedSuperAdminExpiresAt) {
    return cachedSuperAdminId;
  }

  const query = UserModel.findOne({ role: ROLES.SUPER_ADMIN });
  const selected =
    query && typeof (query as any).select === 'function'
      ? (query as any).select('_id')
      : query;
  const admin: any =
    selected && typeof selected.lean === 'function'
      ? await selected.lean()
      : await selected;

  const adminId: Types.ObjectId | null = admin?._id ? (admin._id as Types.ObjectId) : null;

  if (isConnected && adminId) {
    cachedSuperAdminId = adminId;
    cachedSuperAdminExpiresAt = now + ttlMs;
  }

  return adminId;
}

export function clearSuperAdminIdCache(): void {
  cachedSuperAdminId = null;
  cachedSuperAdminExpiresAt = 0;
}
