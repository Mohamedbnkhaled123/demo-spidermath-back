import { studentPresenceCache, IStudentPresenceState } from '../../../config/cache.config';

export interface IPresenceStatusResponse {
  isOnline: boolean;
  activityType: 'WATCHING_LECTURE' | 'SOLVING_ASSESSMENT' | 'IDLE' | 'OFFLINE';
  referenceId?: string;
  referenceTitle?: string;
  lastHeartbeatAt?: Date;
  lastSeenAt?: Date | null;
  currentPlaybackSec?: number;
}

/**
 * PresenceTrackerService
 * Manages in-memory live student attendance and activity heartbeats in RAM LRU Cache (45s TTL).
 * Generates 0 MongoDB writes, delivering lightning-fast real-time visibility for parent dashboard.
 */
export class PresenceTrackerService {
  /**
   * Retrieves real-time presence status of a student.
   */
  static getPresence(studentId: string): IPresenceStatusResponse {
    const cached =
      studentPresenceCache.get(`presence:${studentId}`) ||
      studentPresenceCache.get(studentId);

    if (!cached) {
      return {
        isOnline: false,
        activityType: 'OFFLINE',
        lastSeenAt: null
      };
    }

    return {
      isOnline: true,
      activityType: cached.activityType,
      referenceId: cached.referenceId,
      referenceTitle: cached.referenceTitle,
      lastHeartbeatAt: cached.lastHeartbeatAt,
      lastSeenAt: cached.lastHeartbeatAt || null,
      currentPlaybackSec: cached.currentPlaybackSec
    };
  }

  /**
   * Resolves live presence combining RAM heartbeat cache with persisted DB `last_seen_at`
   * using the 3-minute online activity window and 60-second clock skew tolerance.
   */
  static resolvePresenceWithLastSeen(
    studentId: string,
    persistedLastSeenAt?: Date | string | null,
    nowMs = Date.now()
  ): IPresenceStatusResponse {
    const rawPresence = this.getPresence(studentId);
    const lastSeenAtRaw = rawPresence.lastHeartbeatAt || persistedLastSeenAt || null;
    const lastSeenAt = lastSeenAtRaw ? new Date(lastSeenAtRaw) : null;
    const diff = lastSeenAt ? nowMs - lastSeenAt.getTime() : Infinity;
    const isOnline =
      rawPresence.isOnline || (!!lastSeenAt && diff >= -60 * 1000 && diff < 3 * 60 * 1000);

    return {
      ...rawPresence,
      isOnline,
      activityType:
        isOnline && rawPresence.activityType === 'OFFLINE'
          ? 'IDLE'
          : rawPresence.activityType,
      lastSeenAt: lastSeenAtRaw ? (lastSeenAtRaw as Date) : null
    };
  }

  /**
   * Records student heartbeat in memory (45-second sliding TTL).
   */
  static recordHeartbeat(state: IStudentPresenceState): void {
    studentPresenceCache.set(`presence:${state.studentId}`, state);
  }
}
