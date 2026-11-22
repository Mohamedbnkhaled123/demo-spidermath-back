import mongoose, { Types } from 'mongoose';
import webpush from 'web-push';
import { env } from '../../../config/env.config';
import { PushSubscriptionModel } from '../../../models/push-subscription.model';
import { UserRole } from '../../../common/constants/roles.constant';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';

export interface IWebPushSubscriptionInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface IWebPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  category?: string;
  notificationId?: string;
  icon?: string;
  badge?: string;
}

export interface IWebPushDeliverySummary {
  attempted: number;
  sent: number;
  failed: number;
  pruned: number;
}

export class WebPushService {
  private vapidInitialized = false;

  private ensureVapidConfigured(): boolean {
    const publicKey = (env.VAPID_PUBLIC_KEY || '').trim();
    const privateKey = (env.VAPID_PRIVATE_KEY || '').trim();
    const subject = (env.VAPID_SUBJECT || 'mailto:admin@spider-math.com').trim();

    if (!publicKey || !privateKey) {
      return false;
    }

    if (!this.vapidInitialized) {
      try {
        webpush.setVapidDetails(subject, publicKey, privateKey);
        this.vapidInitialized = true;
      } catch (err) {
        console.warn('[WebPushService] Invalid VAPID configuration:', err);
        return false;
      }
    }

    return true;
  }

  public isConfigured(): boolean {
    return this.ensureVapidConfigured();
  }

  public getPublicKey(): string | null {
    if (!this.ensureVapidConfigured()) {
      return null;
    }
    return (env.VAPID_PUBLIC_KEY || '').trim() || null;
  }

  /**
   * Registers or rebinds a browser push subscription endpoint to the currently logged-in user.
   * Re-binding by unique endpoint prevents stale cross-account notifications on shared devices.
   */
  public async saveSubscription(
    userId: string,
    userRole: UserRole,
    input: IWebPushSubscriptionInput,
    userAgent?: string
  ): Promise<{ subscribed: boolean; endpoint: string }> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new AppError('Invalid user identifier', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const endpoint = typeof input?.endpoint === 'string' ? input.endpoint.trim() : '';
    const p256dh = typeof input?.keys?.p256dh === 'string' ? input.keys.p256dh.trim() : '';
    const auth = typeof input?.keys?.auth === 'string' ? input.keys.auth.trim() : '';

    if (!endpoint || !p256dh || !auth || (!endpoint.startsWith('https://') && !endpoint.startsWith('http://localhost'))) {
      throw new AppError('Invalid Web Push subscription payload', 400, ERROR_CODES.VALIDATION_ERROR_400);
    }

    await PushSubscriptionModel.findOneAndUpdate(
      { endpoint },
      {
        $set: {
          user_id: new Types.ObjectId(userId),
          user_role: userRole,
          endpoint,
          keys: { p256dh, auth },
          user_agent: (userAgent || '').slice(0, 240),
          updated_at: new Date()
        }
      },
      { upsert: true, new: true }
    );

    return { subscribed: true, endpoint };
  }

  /**
   * Removes a browser push subscription on logout or user opt-out.
   */
  public async removeSubscription(userId: string, endpoint?: string): Promise<{ deletedCount: number }> {
    if (!Types.ObjectId.isValid(userId)) {
      return { deletedCount: 0 };
    }

    const trimmedEndpoint = typeof endpoint === 'string' ? endpoint.trim() : '';
    const filter: Record<string, unknown> = trimmedEndpoint
      ? { endpoint: trimmedEndpoint }
      : { user_id: new Types.ObjectId(userId) };

    const result = await PushSubscriptionModel.deleteMany(filter);
    return { deletedCount: result.deletedCount ?? 0 };
  }

  /**
   * Dispatches real-time Web Push notifications to all active devices of the target users.
   * Bounded timeout ensures reliable completion inside Vercel Serverless functions without blocking.
   */
  public async sendToUsers(
    userIds: Array<Types.ObjectId | string>,
    payload: IWebPushPayload
  ): Promise<IWebPushDeliverySummary> {
    const empty: IWebPushDeliverySummary = { attempted: 0, sent: 0, failed: 0, pruned: 0 };

    if (!this.ensureVapidConfigured() || userIds.length === 0) {
      return empty;
    }

    // Avoid Mongoose query buffering hangs inside isolated unit tests without an active DB connection
    if (mongoose.connection.readyState !== 1) {
      return empty;
    }

    const uniqueValidIds = Array.from(
      new Set(
        userIds
          .map((id) => (typeof id === 'string' ? id : id.toString()))
          .filter((id) => Types.ObjectId.isValid(id))
      )
    ).map((id) => new Types.ObjectId(id));

    if (uniqueValidIds.length === 0) {
      return empty;
    }

    let subscriptions: Array<{ _id: Types.ObjectId; endpoint: string; keys: { p256dh: string; auth: string } }> = [];
    try {
      subscriptions = await PushSubscriptionModel.find({
        user_id: { $in: uniqueValidIds }
      })
        .select('_id endpoint keys')
        .lean();
    } catch (err) {
      console.warn('[WebPushService] Failed to query push subscriptions:', err);
      return empty;
    }

    if (subscriptions.length === 0) {
      return empty;
    }

    const serializedPayload = JSON.stringify({
      title: payload.title,
      body: payload.body,
      url: payload.url || '/',
      tag: payload.tag || `spider-math-${Date.now()}`,
      category: payload.category || 'GENERAL',
      notificationId: payload.notificationId || null,
      icon: payload.icon || '/assets/branding/spider-math-logo-v3.png?v=4',
      badge: payload.badge || '/assets/branding/favicon-32x32-v3.png?v=3'
    });

    const staleIds: Types.ObjectId[] = [];
    let sent = 0;
    let failed = 0;

    await Promise.allSettled(
      subscriptions.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.keys.p256dh,
                auth: sub.keys.auth
              }
            },
            serializedPayload,
            {
              TTL: 86400,
              urgency: 'high',
              timeout: 3500
            }
          );
          sent += 1;
        } catch (err: any) {
          failed += 1;
          const statusCode = Number(err?.statusCode || err?.status || 0);
          if (statusCode === 404 || statusCode === 410) {
            staleIds.push(sub._id);
          } else {
            console.warn('[WebPushService] Push delivery failed:', statusCode || err?.message);
          }
        }
      })
    );

    if (staleIds.length > 0) {
      try {
        await PushSubscriptionModel.deleteMany({ _id: { $in: staleIds } });
      } catch (pruneErr) {
        console.warn('[WebPushService] Failed to prune expired push subscriptions:', pruneErr);
      }
    }

    return {
      attempted: subscriptions.length,
      sent,
      failed,
      pruned: staleIds.length
    };
  }

  public async sendToUser(
    userId: Types.ObjectId | string,
    payload: IWebPushPayload
  ): Promise<IWebPushDeliverySummary> {
    return this.sendToUsers([userId], payload);
  }
}

export const webPushService = new WebPushService();
