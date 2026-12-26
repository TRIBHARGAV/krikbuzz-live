import { Router } from 'express';
import {
  askMatchController,
  getMatchBallsController,
  getMatchByIdController,
  getMatchPlayersController,
  getMatchScorecardController,
  listMatchesController,
} from '../controllers/match.controller';
import { authenticate, requireFan } from '../middleware/auth';
import { askMatchRateLimiter } from '../middleware/rateLimit';

const matchRouter = Router();

matchRouter.get('/', listMatchesController);
matchRouter.get('/:id', getMatchByIdController);
matchRouter.get('/:id/balls', getMatchBallsController);
matchRouter.get('/:id/scorecard', getMatchScorecardController);
matchRouter.get('/:id/players', getMatchPlayersController);
matchRouter.post(
  '/:id/ask',
  authenticate,
  requireFan,
  askMatchRateLimiter,
  askMatchController,
);

export { matchRouter };
