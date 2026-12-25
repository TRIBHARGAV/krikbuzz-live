import { Router } from 'express';
import {
  getMatchOverPredictionsController,
  getMatchPredictionStatsController,
  getMyPredictionsController,
  scoreOverPredictionsController,
  submitPredictionController,
} from '../controllers/prediction.controller';
import { authenticate, requireAdmin, requireFan } from '../middleware/auth';

const predictionRouter = Router();

predictionRouter.post('/', authenticate, requireFan, submitPredictionController);
predictionRouter.get('/me', authenticate, requireFan, getMyPredictionsController);
predictionRouter.get(
  '/:matchId/over/:inningsNumber/:overNumber',
  getMatchOverPredictionsController,
);
predictionRouter.get('/:matchId/stats', getMatchPredictionStatsController);
predictionRouter.post(
  '/:matchId/score',
  authenticate,
  requireAdmin,
  scoreOverPredictionsController,
);

export { predictionRouter };
