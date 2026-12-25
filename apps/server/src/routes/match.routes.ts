import { Router } from 'express';
import {
  getMatchBallsController,
  getMatchByIdController,
  getMatchPlayersController,
  getMatchScorecardController,
  listMatchesController,
} from '../controllers/match.controller';

const matchRouter = Router();

matchRouter.get('/', listMatchesController);
matchRouter.get('/:id', getMatchByIdController);
matchRouter.get('/:id/balls', getMatchBallsController);
matchRouter.get('/:id/scorecard', getMatchScorecardController);
matchRouter.get('/:id/players', getMatchPlayersController);

export { matchRouter };
