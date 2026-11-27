import { Types } from 'mongoose';

export interface IReorderItem {
  id: string;
  order_index: number;
}

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

function normalizeReorderId(rawId: unknown): string {
  if (typeof rawId === 'string') {
    return rawId.trim();
  }
  if (rawId instanceof Types.ObjectId) {
    return rawId.toHexString();
  }
  return '';
}

function normalizeOrderIndex(rawOrder: unknown, fallbackIdx: number): number {
  if (rawOrder === undefined || rawOrder === null || rawOrder === '') {
    return Math.max(1, fallbackIdx + 1);
  }
  const parsed = Number(rawOrder);
  if (!Number.isFinite(parsed)) {
    return Math.max(1, fallbackIdx + 1);
  }
  return Math.max(1, parsed);
}

/**
 * Parses multi-format batch reorder payloads:
 * - string[] of IDs (sequential 1..N)
 * - Array<{ id/_id, order_index/order }>
 * - { [arrayKey]: string[] } (e.g. unitIds, lectureIds)
 * - { items: Array<{ id/_id, order_index/order }> }
 * Returns only entries with valid 24-hex MongoDB ObjectIds and finite positive clamped order_index >= 1.
 */
export function parseReorderPayload(payload: any, arrayKey?: string): IReorderItem[] {
  let updates: IReorderItem[] = [];

  if (Array.isArray(payload)) {
    if (typeof payload[0] === 'string' || payload[0] instanceof Types.ObjectId) {
      updates = (payload as unknown[]).map((id, idx) => ({
        id: normalizeReorderId(id),
        order_index: idx + 1
      }));
    } else {
      updates = (payload as any[]).map((it, idx) => ({
        id: normalizeReorderId(it?.id ?? it?._id),
        order_index: normalizeOrderIndex(it?.order_index ?? it?.order, idx)
      }));
    }
  } else if (payload && typeof payload === 'object') {
    if (arrayKey && Array.isArray(payload[arrayKey])) {
      updates = payload[arrayKey].map((id: unknown, idx: number) => ({
        id: normalizeReorderId(id),
        order_index: idx + 1
      }));
    } else if (Array.isArray(payload.items)) {
      updates = payload.items.map((it: any, idx: number) => ({
        id: normalizeReorderId(it?.id ?? it?._id),
        order_index: normalizeOrderIndex(it?.order_index ?? it?.order, idx)
      }));
    }
  }

  return updates.filter((u) => OBJECT_ID_HEX_REGEX.test(u.id) && Types.ObjectId.isValid(u.id));
}

/**
 * Converts validated reorder entries into MongoDB bulkWrite updateOne operations.
 */
export function buildOrderBulkOps(updates: IReorderItem[]) {
  return updates.map((u) => ({
    updateOne: {
      filter: { _id: new Types.ObjectId(u.id) },
      update: { $set: { order_index: u.order_index } }
    }
  }));
}
