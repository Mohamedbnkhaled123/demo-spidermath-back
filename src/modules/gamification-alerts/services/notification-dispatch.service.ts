import { Types } from 'mongoose';
import {
  NotificationModel,
  INotification,
  INotificationDocument
} from '../../../models/notification.model';
import { webPushService, IWebPushPayload } from './web-push.service';

export type NotificationCreatePayload = Omit<INotification, 'created_at'> & {
  created_at?: Date;
};

function buildPushPayload(
  notif: NotificationCreatePayload,
  notificationId?: Types.ObjectId | string
): IWebPushPayload {
  return {
    title: notif.title_ar || notif.title_en || 'منصة سبايدر ماث',
    body: notif.body_ar || notif.body_en || 'لديك إشعار جديد في منصة سبايدر ماث',
    url: notif.action_url || '/',
    tag: notificationId ? `spider-${notificationId.toString()}` : `spider-${notif.alert_category}`,
    category: notif.alert_category,
    notificationId: notificationId ? notificationId.toString() : undefined
  };
}

/**
 * Centralized Notification Dispatcher
 * Persists notifications in MongoDB AND awaits bounded real-time Web Push delivery
 * so serverless environments (Vercel) never terminate before push delivery completes.
 */
export class NotificationDispatchService {
  public async dispatchOne(
    payload: NotificationCreatePayload
  ): Promise<INotificationDocument | null> {
    const saved = await NotificationModel.create(payload);

    try {
      await webPushService.sendToUser(
        payload.recipient_id,
        buildPushPayload(payload, (saved as any)?._id)
      );
    } catch (pushErr) {
      console.warn('[NotificationDispatchService] Single push failed silently:', pushErr);
    }

    return saved;
  }

  public async dispatchMany(
    payloads: NotificationCreatePayload[]
  ): Promise<number> {
    if (!payloads.length) {
      return 0;
    }

    const inserted = await NotificationModel.insertMany(payloads, { ordered: false });

    try {
      const sample = payloads[0]!;
      const recipientIds = payloads.map((p) => p.recipient_id);
      await webPushService.sendToUsers(recipientIds, buildPushPayload(sample));
    } catch (pushErr) {
      console.warn('[NotificationDispatchService] Bulk push failed silently:', pushErr);
    }

    return inserted.length;
  }
}

export const notificationDispatchService = new NotificationDispatchService();
