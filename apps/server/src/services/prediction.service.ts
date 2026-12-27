import type {
  MatchLeaderboardResponse,
  MatchOverPredictionsResponse,
  MatchPredictionStatsResponse,
  PredictionBucket,
  PredictionRecord,
  ScoreOverResponse,
  SubmitPredictionRequest,
  UserPredictionsResponse,
} from '@krikbuzz/shared';
import type { Pool } from 'pg';
import { logger } from '../config/logger';
import { withTransaction } from '../db/client';
import { DatabaseConflictError } from '../db/errors';
import { findMatchById } from '../repositories/matches.repository';
import {
  createPrediction,
  findPendingPredictionsByMatchAndOver,
  findPredictionsByMatchAndOver,
  findUserPredictions,
  getInningsOverBallSummary,
  getLeaderboardPage,
  getPredictionStatsByMatch,
  hasBallInInningsOver,
  markPredictionScored,
} from '../repositories/predictions.repository';
import { AppError } from '../utils/AppError';

interface LockedInningsRow {
  id: string;
  match_id: string;
  innings_number: number;
  wickets: number;
  legal_balls: number;
}

const BUCKET_ORDER: readonly PredictionBucket[] = ['0-5', '6-10', '11+'];

/**
 * Classifies total runs scored in an over into one of the three prediction buckets.
 */
export function classifyRunsBucket(runs: number): PredictionBucket {
  if (!Number.isFinite(runs) || runs < 0) {
    throw new Error('Over runs must be a non-negative number');
  }
  if (runs <= 5) {
    return '0-5';
  }
  if (runs <= 10) {
    return '6-10';
  }
  return '11+';
}

/**
 * Competition scoring rule:
 * - Exact bucket match: 10 points
 * - Adjacent bucket ('0-5' <-> '6-10', '6-10' <-> '11+'): 3 points
 * - Non-adjacent: 0 points
 */
export function calculatePredictionPoints(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): number {
  const predictedIdx = BUCKET_ORDER.indexOf(predicted);
  const actualIdx = BUCKET_ORDER.indexOf(actual);

  if (predictedIdx === -1 || actualIdx === -1) {
    throw new Error('Invalid prediction bucket');
  }

  const distance = Math.abs(predictedIdx - actualIdx);
  if (distance === 0) {
    return 10;
  }
  if (distance === 1) {
    return 3;
  }
  return 0;
}

export interface SubmitPredictionServiceInput extends SubmitPredictionRequest {
  userId: string;
}

export async function submitPrediction(
  input: SubmitPredictionServiceInput,
): Promise<PredictionRecord> {
  return withTransaction(async (client) => {
    const match = await findMatchById(input.matchId, client);
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${input.matchId}' not found`);
    }

    if (match.status === 'completed') {
      throw new AppError(
        409,
        'MATCH_COMPLETED',
        'Predictions are closed because the match has completed',
      );
    }

    if (match.currentInnings > input.inningsNumber) {
      throw new AppError(
        409,
        'OVER_LOCKED',
        `Innings ${input.inningsNumber} is already closed for predictions`,
      );
    }

    const inningsRes = await client.query<LockedInningsRow>(
      `SELECT i.id, i.match_id, i.innings_number, i.wickets, i.legal_balls
       FROM innings i
       INNER JOIN matches m ON m.id = i.match_id
       WHERE i.match_id = $1
         AND i.innings_number = $2
         AND i.cycle_id = m.current_cycle_id
       FOR UPDATE OF i`,
      [input.matchId, input.inningsNumber],
    );
    const innings = inningsRes.rows[0];
    if (!innings) {
      throw new AppError(
        400,
        'INVALID_INNINGS',
        `Innings ${input.inningsNumber} does not exist for match '${input.matchId}'`,
      );
    }

    if (innings.wickets >= 10) {
      throw new AppError(
        409,
        'OVER_LOCKED',
        'Predictions are locked because the innings has ended',
      );
    }

    const currentOverNumber = Math.floor(innings.legal_balls / 6) + 1;
    if (currentOverNumber > input.overNumber) {
      throw new AppError(
        409,
        'OVER_LOCKED',
        `Predictions for over ${input.overNumber} are locked`,
      );
    }

    const overStarted = await hasBallInInningsOver(
      innings.id,
      input.overNumber,
      client,
    );
    if (overStarted) {
      throw new AppError(
        409,
        'OVER_LOCKED',
        `Predictions are locked because over ${input.overNumber} has already started`,
      );
    }

    try {
      return await createPrediction(
        {
          matchId: input.matchId,
          userId: input.userId,
          inningsNumber: input.inningsNumber,
          overNumber: input.overNumber,
          bucket: input.bucket,
        },
        client,
      );
    } catch (err) {
      if (err instanceof DatabaseConflictError) {
        throw new AppError(
          409,
          'DUPLICATE_PREDICTION',
          'You have already submitted a prediction for this over',
        );
      }
      throw err;
    }
  });
}

export async function getUserMatchPredictions(
  matchId: string,
  userId: string,
): Promise<UserPredictionsResponse> {
  const match = await findMatchById(matchId);
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
  }

  const predictions = await findUserPredictions(matchId, userId);
  return {
    matchId,
    predictions,
  };
}

export async function getMatchOverPredictions(
  matchId: string,
  inningsNumber: number,
  overNumber: number,
): Promise<MatchOverPredictionsResponse> {
  const match = await findMatchById(matchId);
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
  }

  const predictions = await findPredictionsByMatchAndOver(
    matchId,
    inningsNumber,
    overNumber,
  );
  return {
    matchId,
    inningsNumber,
    overNumber,
    predictions,
  };
}

export async function getMatchPredictionStats(
  matchId: string,
  filters?: { inningsNumber?: number; overNumber?: number },
): Promise<MatchPredictionStatsResponse> {
  const match = await findMatchById(matchId);
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
  }

  const summary = await getPredictionStatsByMatch(matchId, filters);
  return {
    matchId,
    ...(filters?.inningsNumber !== undefined
      ? { inningsNumber: filters.inningsNumber }
      : {}),
    ...(filters?.overNumber !== undefined
      ? { overNumber: filters.overNumber }
      : {}),
    ...summary,
  };
}

export type OverScoredListener = (result: ScoreOverResponse) => void;

let onOverScoredListener: OverScoredListener | null = null;

/**
 * Registers a post-commit callback invoked when `scoreCompletedOver` awards
 * points to at least one pending prediction.
 */
export function setOnOverScoredListener(
  listener: OverScoredListener | null,
): void {
  onOverScoredListener = listener;
}

export async function getMatchLeaderboard(
  matchId: string,
  options: { limit?: number; offset?: number } = {},
): Promise<MatchLeaderboardResponse> {
  const match = await findMatchById(matchId);
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
  }

  const limit = Math.max(1, Math.min(options.limit ?? 50, 100));
  const offset = Math.max(0, options.offset ?? 0);

  const page = await getLeaderboardPage(matchId, { limit, offset });

  return {
    matchId,
    leaderboard: page.entries,
    pagination: {
      limit,
      offset,
      totalEntries: page.totalEntries,
      hasMore: offset + page.entries.length < page.totalEntries,
    },
  };
}

/**
 * Scores all pending predictions for a completed over using persisted `balls`
 * data only. Idempotent: predictions already marked `'scored'` are never
 * awarded points twice. Emits the post-commit listener only when `scoredCount > 0`.
 */
export async function scoreCompletedOver(
  matchId: string,
  inningsNumber: number,
  overNumber: number,
  pool?: Pool,
): Promise<ScoreOverResponse> {
  const result = await withTransaction(async (client) => {
    const match = await findMatchById(matchId, client);
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
    }

    const inningsRes = await client.query<LockedInningsRow>(
      `SELECT i.id, i.match_id, i.innings_number, i.wickets, i.legal_balls
       FROM innings i
       INNER JOIN matches m ON m.id = i.match_id
       WHERE i.match_id = $1
         AND i.innings_number = $2
         AND i.cycle_id = m.current_cycle_id
       FOR UPDATE OF i`,
      [matchId, inningsNumber],
    );
    const innings = inningsRes.rows[0];
    if (!innings) {
      throw new AppError(
        400,
        'INVALID_INNINGS',
        `Innings ${inningsNumber} does not exist for match '${matchId}'`,
      );
    }

    const summary = await getInningsOverBallSummary(
      innings.id,
      overNumber,
      client,
    );
    const inningsEnded =
      innings.wickets >= 10 ||
      match.status === 'completed' ||
      match.currentInnings > inningsNumber;
    const overCompleted =
      summary.legalBalls >= 6 || (inningsEnded && summary.ballCount > 0);

    if (!overCompleted) {
      throw new AppError(
        409,
        'OVER_NOT_COMPLETED',
        `Over ${overNumber} of innings ${inningsNumber} is not yet completed`,
      );
    }

    const actualBucket = classifyRunsBucket(summary.totalRuns);
    const pendingPredictions = await findPendingPredictionsByMatchAndOver(
      matchId,
      inningsNumber,
      overNumber,
      client,
    );

    let scoredCount = 0;
    let totalPointsAwarded = 0;

    for (const prediction of pendingPredictions) {
      const points = calculatePredictionPoints(prediction.bucket, actualBucket);
      const updated = await markPredictionScored(prediction.id, points, client);
      if (updated) {
        scoredCount += 1;
        totalPointsAwarded += points;
      }
    }

    return {
      matchId,
      inningsNumber,
      overNumber,
      actualRuns: summary.totalRuns,
      actualBucket,
      scoredCount,
      totalPointsAwarded,
    };
  }, pool);

  if (result.scoredCount > 0 && onOverScoredListener) {
    try {
      onOverScoredListener(result);
    } catch (err) {
      logger.warn(
        {
          matchId,
          inningsNumber,
          overNumber,
          err: err instanceof Error ? err.message : String(err),
        },
        'Non-fatal error in post-commit over-scored listener',
      );
    }
  }

  return result;
}
