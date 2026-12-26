import { Router } from 'express';
import {
  getMatchLeaderboardController,
  getMatchOverPredictionsController,
  getMatchPredictionStatsController,
  getMyPredictionsController,
  scoreOverPredictionsController,
  submitPredictionController,
} from '../controllers/prediction.controller';
import { authenticate, requireAdmin, requireFan } from '../middleware/auth';
import { predictionSubmitRateLimiter } from '../middleware/rateLimit';

const predictionRouter = Router();

predictionRouter.post(
  '/',
  authenticate,
  requireFan,
  predictionSubmitRateLimiter,
  submitPredictionController,
);
predictionRouter.get('/me', authenticate, requireFan, getMyPredictionsController);
predictionRouter.get(
  '/:matchId/over/:inningsNumber/:overNumber',
  getMatchOverPredictionsController,
);
predictionRouter.get('/:matchId/stats', getMatchPredictionStatsController);
predictionRouter.get('/:matchId/leaderboard', getMatchLeaderboardController);
predictionRouter.post(
  '/:matchId/score',
  authenticate,
  requireAdmin,
  scoreOverPredictionsController,
);

export { predictionRouter };
