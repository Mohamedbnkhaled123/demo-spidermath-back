import { Request, Response, NextFunction } from 'express';
import { NotificationsService } from '../services/notifications.service';
import { webPushService } from '../services/web-push.service';
import { UserRole } from '../../../common/constants/roles.constant';

export class NotificationsController {
  constructor(private notificationsService: NotificationsService) {}

  /**
   * Retrieves paginated notifications for the user
   * GET /api/v1/notifications
   */
  getUserNotifications = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const page = req.query.page ? parseInt(req.query.page as string, 10) : undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const unreadOnly = req.query.unreadOnly === 'true';

      const result = await this.notificationsService.getUserNotifications(req.user!.sub, {
        page,
        limit,
        unreadOnly
      });

      res.status(200).json({
        success: true,
        data: result
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Marks a single notification as read
   * PATCH /api/v1/notifications/:id/read
   */
  markAsRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.notificationsService.markAsRead(
        req.user!.sub,
        req.params.id as string
      );
      res.status(200).json({
        success: true,
        data: result
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Marks all notifications as read
   * PATCH /api/v1/notifications/read-all
   */
  markAllAsRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.notificationsService.markAllAsRead(req.user!.sub);
      res.status(200).json({
        success: true,
        data: result
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Returns VAPID public key for browser PushManager subscription
   * GET /api/v1/notifications/push/vapid-public-key
   */
  getVapidPublicKey = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const publicKey = webPushService.getPublicKey();
      res.status(200).json({
        success: true,
        data: {
          publicKey,
          isConfigured: Boolean(publicKey)
        }
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Registers/updates the authenticated user's browser Web Push subscription
   * POST /api/v1/notifications/push/subscribe
   */
  subscribePush = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await webPushService.saveSubscription(
        req.user!.sub,
        req.user!.role as UserRole,
        req.body,
        req.header('User-Agent')
      );
      res.status(200).json({
        success: true,
        data: result
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Unregisters a browser Web Push subscription endpoint (logout or opt-out)
   * POST /api/v1/notifications/push/unsubscribe
   */
  unsubscribePush = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await webPushService.removeSubscription(
        req.user!.sub,
        req.body?.endpoint
      );
      res.status(200).json({
        success: true,
        data: result
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Sends a real end-to-end test Web Push to all active devices of the authenticated user
   * POST /api/v1/notifications/push/test
   */
  sendTestPush = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const role = req.user!.role;
      const targetUrl = role === 'SUPER_ADMIN' ? '/admin' : (role === 'PARENT' ? '/parent' : '/student');
      const result = await webPushService.sendToUser(req.user!.sub, {
        title: 'سبايدر ماث | تم تفعيل إشعارات الجهاز بنجاح',
        body: 'ستصلك الآن إشعارات المنصة بشكل لحظي حتى عندما يكون الموقع مغلقاً!',
        url: targetUrl,
        tag: `spider-push-test-${Date.now()}`,
        category: 'PUSH_TEST'
      });
      res.status(200).json({
        success: true,
        data: result
      });
    } catch (error) {
      next(error);
    }
  };
}
