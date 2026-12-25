import type {
  MatchLeaderboardResponse,
  MatchOverPredictionsResponse,
  MatchPredictionStatsResponse,
  ScoreOverResponse,
  SubmitPredictionResponse,
  UserPredictionsResponse,
} from '@krikbuzz/shared';
import type { Request, Response } from 'express';
import {
  getMatchLeaderboard,
  getMatchOverPredictions,
  getMatchPredictionStats,
  getUserMatchPredictions,
  scoreCompletedOver,
  submitPrediction,
} from '../services/prediction.service';
import { AppError } from '../utils/AppError';
import {
  validateLeaderboardQuery,
  validateMatchIdParam,
  validateOverParams,
  validateScoreOverBody,
  validateStatsQuery,
  validateSubmitPredictionBody,
} from '../validators/prediction.validator';

export async function submitPredictionController(
  req: Request,
  res: Response<SubmitPredictionResponse>,
): Promise<void> {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  }

  const input = validateSubmitPredictionBody(req.body);
  const prediction = await submitPrediction({
    ...input,
    userId: req.user.id,
  });

  res.status(201).json({ prediction });
}

export async function getMyPredictionsController(
  req: Request,
  res: Response<UserPredictionsResponse>,
): Promise<void> {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  }

  const matchId = validateMatchIdParam(req.query.matchId);
  const result = await getUserMatchPredictions(matchId, req.user.id);
  res.status(200).json(result);
}

export async function getMatchOverPredictionsController(
  req: Request,
  res: Response<MatchOverPredictionsResponse>,
): Promise<void> {
  const { matchId, inningsNumber, overNumber } = validateOverParams(req.params);
  const result = await getMatchOverPredictions(
    matchId,
    inningsNumber,
    overNumber,
  );
  res.status(200).json(result);
}

export async function getMatchPredictionStatsController(
  req: Request,
  res: Response<MatchPredictionStatsResponse>,
): Promise<void> {
  const matchId = validateMatchIdParam(req.params.matchId);
  const filters = validateStatsQuery(req.query);
  const result = await getMatchPredictionStats(matchId, filters);
  res.status(200).json(result);
}

export async function scoreOverPredictionsController(
  req: Request,
  res: Response<ScoreOverResponse>,
): Promise<void> {
  const matchId = validateMatchIdParam(req.params.matchId);
  const { inningsNumber, overNumber } = validateScoreOverBody(req.body);
  const result = await scoreCompletedOver(matchId, inningsNumber, overNumber);
  res.status(200).json(result);
}

export async function getMatchLeaderboardController(
  req: Request,
  res: Response<MatchLeaderboardResponse>,
): Promise<void> {
  const matchId = validateMatchIdParam(req.params.matchId);
  const { limit, offset } = validateLeaderboardQuery(req.query);
  const result = await getMatchLeaderboard(matchId, { limit, offset });
  res.status(200).json(result);
}
