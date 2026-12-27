import type {
  AskMatchResponse,
  MatchBallsResponse,
  MatchDetailResponse,
  MatchListResponse,
  MatchPlayersResponse,
  MatchReplayResponse,
  MatchScorecardResponse,
} from '@krikbuzz/shared';
import type { Request, Response } from 'express';
import {
  askMatchQuestionSchema,
  askTheMatch,
} from '../ai/askMatch.service';
import {
  getMatchBallsSince,
  getMatchDetail,
  getMatchesList,
  getMatchPlayersWithStats,
  getMatchReplay,
  getMatchScoreboard,
} from '../services/matchRead.service';
import { BallSimulator, demoBallSimulator } from '../simulator/ballSimulator';
import { AppError } from '../utils/AppError';
import {
  matchBallsQuerySchema,
  matchReplayQuerySchema,
} from '../validators/match.validator';

function getMatchIdParam(req: Request): string {
  const id = req.params.id;
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new AppError(400, 'INVALID_MATCH_ID', 'Match ID parameter is required');
  }
  return id.trim();
}

export async function listMatchesController(
  _req: Request,
  res: Response<MatchListResponse>,
): Promise<void> {
  const result = await getMatchesList();
  res.status(200).json(result);
}

export async function getMatchByIdController(
  req: Request,
  res: Response<MatchDetailResponse>,
): Promise<void> {
  const matchId = getMatchIdParam(req);
  const result = await getMatchDetail(matchId);
  res.status(200).json(result);
}

export async function getMatchBallsController(
  req: Request,
  res: Response<MatchBallsResponse>,
): Promise<void> {
  const matchId = getMatchIdParam(req);
  const parsed = matchBallsQuerySchema.safeParse({
    since: req.query.since,
    limit: req.query.limit,
  });

  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => issue.message)
      .join('; ');
    throw new AppError(400, 'VALIDATION_ERROR', message);
  }

  const result = await getMatchBallsSince(
    matchId,
    parsed.data.since,
    parsed.data.limit,
  );
  res.status(200).json(result);
}

export async function getMatchScorecardController(
  req: Request,
  res: Response<MatchScorecardResponse>,
): Promise<void> {
  const matchId = getMatchIdParam(req);
  const result = await getMatchScoreboard(matchId);
  res.status(200).json(result);
}

export async function getMatchPlayersController(
  req: Request,
  res: Response<MatchPlayersResponse>,
): Promise<void> {
  const matchId = getMatchIdParam(req);
  const result = await getMatchPlayersWithStats(matchId);
  res.status(200).json(result);
}

export async function getMatchReplayController(
  req: Request,
  res: Response<MatchReplayResponse>,
): Promise<void> {
  const matchId = getMatchIdParam(req);
  const parsed = matchReplayQuerySchema.safeParse({
    cycleId: req.query.cycleId,
    innings: req.query.innings,
  });

  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => i.message).join('; ');
    throw new AppError(400, 'INVALID_QUERY', message);
  }

  const result = await getMatchReplay(matchId, {
    cycleId: parsed.data.cycleId,
    inningsNumber: parsed.data.innings,
  });
  res.status(200).json(result);
}

export async function askMatchController(
  req: Request,
  res: Response<AskMatchResponse>,
): Promise<void> {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  }

  const matchId = getMatchIdParam(req);
  const parsed = askMatchQuestionSchema.safeParse(req.body);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => issue.message)
      .join('; ');
    throw new AppError(400, 'VALIDATION_ERROR', message);
  }

  const result = await askTheMatch(matchId, parsed.data.question);
  res.status(200).json(result);
}

/**
 * Admin-only endpoint to trigger one simulated delivery for a match.
 */
export async function simulateMatchController(
  req: Request,
  res: Response,
): Promise<void> {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  }

  const matchId = getMatchIdParam(req);
  const simulator =
    matchId === 'demo' ? demoBallSimulator : new BallSimulator({ matchId });
  const result = await simulator.stepOnce();

  if (!result) {
    throw new AppError(
      409,
      'SIMULATOR_STEP_UNAVAILABLE',
      `Unable to simulate a delivery for match "${matchId}"`,
    );
  }

  res.status(201).json(result);
}
