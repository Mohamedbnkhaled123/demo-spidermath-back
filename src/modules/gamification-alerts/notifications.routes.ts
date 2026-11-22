import { Router } from 'express';
import { NotificationsService } from './services/notifications.service';
import { NotificationsController } from './controllers/notifications.controller';
import { authenticateJwt } from '../../middlewares/auth.middleware';

const notificationsService = new NotificationsService();
export const notificationsController = new NotificationsController(notificationsService);

export const notificationsRouter = Router();

// All notification routes require authenticated user
notificationsRouter.use(authenticateJwt);

// Get paginated notifications
notificationsRouter.get('/', notificationsController.getUserNotifications);

// Real-Time Web Push (VAPID) endpoints
notificationsRouter.get('/push/vapid-public-key', notificationsController.getVapidPublicKey);
notificationsRouter.post('/push/subscribe', notificationsController.subscribePush);
notificationsRouter.post('/push/unsubscribe', notificationsController.unsubscribePush);
notificationsRouter.post('/push/test', notificationsController.sendTestPush);

// Mark all as read
notificationsRouter.patch('/read-all', notificationsController.markAllAsRead);

// Mark single notification as read
notificationsRouter.patch('/:id/read', notificationsController.markAsRead);
