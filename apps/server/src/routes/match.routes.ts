import { Router } from 'express';
import {
  listChatMessagesController,
  postChatMessageController,
} from '../controllers/chat.controller';
import {
  askMatchController,
  getMatchBallsController,
  getMatchByIdController,
  getMatchPlayersController,
  getMatchReplayController,
  getMatchScorecardController,
  listMatchesController,
  simulateMatchController,
} from '../controllers/match.controller';
import {
  getMatchLeaderboardController,
  submitPredictionController,
} from '../controllers/prediction.controller';
import { authenticate, requireAdmin, requireFan } from '../middleware/auth';
import {
  askMatchRateLimiter,
  chatSubmitRateLimiter,
  predictionSubmitRateLimiter,
} from '../middleware/rateLimit';

const matchRouter = Router();

matchRouter.get('/', listMatchesController);
matchRouter.get('/:id', getMatchByIdController);
matchRouter.get('/:id/balls', getMatchBallsController);
matchRouter.get('/:id/scorecard', getMatchScorecardController);
matchRouter.get('/:id/players', getMatchPlayersController);
matchRouter.get('/:id/replay', getMatchReplayController);
matchRouter.get('/:id/leaderboard', (req, res, next) => {
  (req.params as Record<string, string>).matchId = req.params.id ?? '';
  void getMatchLeaderboardController(req, res).catch(next);
});
matchRouter.post(
  '/:id/predictions',
  authenticate,
  requireFan,
  predictionSubmitRateLimiter,
  (req, res, next) => {
    const bodyObj =
      typeof req.body === 'object' && req.body !== null
        ? (req.body as Record<string, unknown>)
        : {};
    req.body = { ...bodyObj, matchId: req.params.id };
    void submitPredictionController(req, res).catch(next);
  },
);
matchRouter.get('/:id/chat', (req, res, next) => {
  (req.params as Record<string, string>).matchId = req.params.id ?? '';
  void listChatMessagesController(req, res).catch(next);
});
matchRouter.post(
  '/:id/chat',
  authenticate,
  requireFan,
  chatSubmitRateLimiter,
  (req, res, next) => {
    (req.params as Record<string, string>).matchId =
      typeof req.params.id === 'string' ? req.params.id : '';
    void postChatMessageController(req, res).catch(next);
  },
);
matchRouter.post(
  '/:id/ask',
  authenticate,
  requireFan,
  askMatchRateLimiter,
  askMatchController,
);
matchRouter.post(
  '/:id/simulate',
  authenticate,
  requireAdmin,
  simulateMatchController,
);

export { matchRouter };
