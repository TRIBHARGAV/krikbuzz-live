import { Router } from 'express';
import {
  getChatStatsController,
  listChatMessagesController,
  postChatMessageController,
} from '../controllers/chat.controller';
import { authenticate, requireFan } from '../middleware/auth';
import { chatSubmitRateLimiter } from '../middleware/rateLimit';

const chatRouter = Router();

chatRouter.post(
  '/:matchId/messages',
  authenticate,
  requireFan,
  chatSubmitRateLimiter,
  postChatMessageController,
);
chatRouter.get('/:matchId/messages', listChatMessagesController);
chatRouter.get('/:matchId/stats', getChatStatsController);

export { chatRouter };
