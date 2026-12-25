import type {
  LeaderboardEntry,
  PredictionBucket,
  PredictionBucketCount,
  PredictionRecord,
  PredictionStatus,
  RankedLeaderboardEntry,
} from '@krikbuzz/shared';
import { getDbPool, type Queryable } from '../db/client';
import { mapPostgresError } from '../db/errors';

interface PredictionRow {
  id: string;
  match_id: string;
  user_id: string;
  innings_number: number;
  over_number: number;
  bucket: PredictionBucket;
  points: number;
  status: PredictionStatus;
  scored_at: Date | string | null;
  created_at: Date | string;
}

interface LeaderboardRow {
  rank: number;
  user_id: string;
  name: string;
  total_points: number;
  predictions_count: number;
  scored_predictions_count: number;
  total_entries: number;
}

interface OverBallSummaryRow {
  total_runs: number;
  legal_balls: number;
  ball_count: number;
}

interface PredictionBucketStatsRow {
  bucket: PredictionBucket;
  count: number;
  scored_count: number;
  pending_count: number;
  total_points: number;
}

export interface CreatePredictionInput {
  matchId: string;
  userId: string;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucket;
  points?: number;
}

export interface OverBallSummary {
  totalRuns: number;
  legalBalls: number;
  ballCount: number;
}

export interface PredictionStatsSummary {
  totalPredictions: number;
  scoredPredictions: number;
  pendingPredictions: number;
  totalPointsAwarded: number;
  buckets: PredictionBucketCount[];
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapPrediction(row: PredictionRow): PredictionRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    inningsNumber: row.innings_number,
    overNumber: row.over_number,
    bucket: row.bucket,
    points: row.points,
    status: row.status ?? 'pending',
    scoredAt: row.scored_at ? toIsoString(row.scored_at) : null,
    createdAt: toIsoString(row.created_at),
  };
}

const PREDICTION_COLUMNS = `id, match_id, user_id, innings_number, over_number, bucket, points, status, scored_at, created_at`;

export async function createPrediction(
  input: CreatePredictionInput,
  db: Queryable = getDbPool(),
): Promise<PredictionRecord> {
  try {
    const result = await db.query<PredictionRow>(
      `INSERT INTO predictions (
         match_id, user_id, innings_number, over_number, bucket, points
       )
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${PREDICTION_COLUMNS}`,
      [
        input.matchId,
        input.userId,
        input.inningsNumber,
        input.overNumber,
        input.bucket,
        input.points ?? 0,
      ],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('Failed to create prediction record');
    }
    return mapPrediction(row);
  } catch (err) {
    return mapPostgresError(err);
  }
}

export async function findPredictionsByMatchAndOver(
  matchId: string,
  inningsNumber: number,
  overNumber: number,
  db: Queryable = getDbPool(),
): Promise<PredictionRecord[]> {
  const result = await db.query<PredictionRow>(
    `SELECT ${PREDICTION_COLUMNS}
     FROM predictions
     WHERE match_id = $1 AND innings_number = $2 AND over_number = $3
     ORDER BY created_at ASC`,
    [matchId, inningsNumber, overNumber],
  );
  return result.rows.map(mapPrediction);
}

export async function findPendingPredictionsByMatchAndOver(
  matchId: string,
  inningsNumber: number,
  overNumber: number,
  db: Queryable = getDbPool(),
): Promise<PredictionRecord[]> {
  const result = await db.query<PredictionRow>(
    `SELECT ${PREDICTION_COLUMNS}
     FROM predictions
     WHERE match_id = $1
       AND innings_number = $2
       AND over_number = $3
       AND status = 'pending'
     ORDER BY created_at ASC
     FOR UPDATE`,
    [matchId, inningsNumber, overNumber],
  );
  return result.rows.map(mapPrediction);
}

export async function markPredictionScored(
  predictionId: string,
  points: number,
  db: Queryable = getDbPool(),
): Promise<PredictionRecord | null> {
  const result = await db.query<PredictionRow>(
    `UPDATE predictions
     SET points = $2,
         status = 'scored',
         scored_at = NOW()
     WHERE id = $1
       AND status = 'pending'
     RETURNING ${PREDICTION_COLUMNS}`,
    [predictionId, points],
  );
  const row = result.rows[0];
  return row ? mapPrediction(row) : null;
}

export async function findUserPredictions(
  matchId: string,
  userId: string,
  db: Queryable = getDbPool(),
): Promise<PredictionRecord[]> {
  const result = await db.query<PredictionRow>(
    `SELECT ${PREDICTION_COLUMNS}
     FROM predictions
     WHERE match_id = $1 AND user_id = $2
     ORDER BY innings_number ASC, over_number ASC`,
    [matchId, userId],
  );
  return result.rows.map(mapPrediction);
}

export async function hasBallInInningsOver(
  inningsId: string,
  overNumber: number,
  db: Queryable = getDbPool(),
): Promise<boolean> {
  const result = await db.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM balls
       WHERE innings_id = $1 AND over_number = $2
     ) AS exists`,
    [inningsId, overNumber],
  );
  return Boolean(result.rows[0]?.exists);
}

export async function getInningsOverBallSummary(
  inningsId: string,
  overNumber: number,
  db: Queryable = getDbPool(),
): Promise<OverBallSummary> {
  const result = await db.query<OverBallSummaryRow>(
    `SELECT COALESCE(SUM(total_runs), 0)::int AS total_runs,
            COUNT(*) FILTER (WHERE is_legal_delivery = TRUE)::int AS legal_balls,
            COUNT(*)::int AS ball_count
     FROM balls
     WHERE innings_id = $1 AND over_number = $2`,
    [inningsId, overNumber],
  );
  const row = result.rows[0];
  return {
    totalRuns: row?.total_runs ?? 0,
    legalBalls: row?.legal_balls ?? 0,
    ballCount: row?.ball_count ?? 0,
  };
}

export async function getPredictionStatsByMatch(
  matchId: string,
  filters?: { inningsNumber?: number; overNumber?: number },
  db: Queryable = getDbPool(),
): Promise<PredictionStatsSummary> {
  const conditions: string[] = ['match_id = $1'];
  const params: Array<string | number> = [matchId];

  if (filters?.inningsNumber !== undefined) {
    params.push(filters.inningsNumber);
    conditions.push(`innings_number = $${params.length}`);
  }
  if (filters?.overNumber !== undefined) {
    params.push(filters.overNumber);
    conditions.push(`over_number = $${params.length}`);
  }

  const result = await db.query<PredictionBucketStatsRow>(
    `SELECT bucket,
            COUNT(*)::int AS count,
            COUNT(*) FILTER (WHERE status = 'scored')::int AS scored_count,
            COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count,
            COALESCE(SUM(points), 0)::int AS total_points
     FROM predictions
     WHERE ${conditions.join(' AND ')}
     GROUP BY bucket`,
    params,
  );

  const countByBucket = new Map<PredictionBucket, number>([
    ['0-5', 0],
    ['6-10', 0],
    ['11+', 0],
  ]);

  let totalPredictions = 0;
  let scoredPredictions = 0;
  let pendingPredictions = 0;
  let totalPointsAwarded = 0;

  for (const row of result.rows) {
    countByBucket.set(row.bucket, row.count);
    totalPredictions += row.count;
    scoredPredictions += row.scored_count;
    pendingPredictions += row.pending_count;
    totalPointsAwarded += row.total_points;
  }

  const buckets: PredictionBucketCount[] = (
    ['0-5', '6-10', '11+'] as const
  ).map((bucket) => ({
    bucket,
    count: countByBucket.get(bucket) ?? 0,
  }));

  return {
    totalPredictions,
    scoredPredictions,
    pendingPredictions,
    totalPointsAwarded,
    buckets,
  };
}

export interface LeaderboardPageResult {
  entries: RankedLeaderboardEntry[];
  totalEntries: number;
}

export async function getLeaderboard(
  matchId: string,
  limit = 50,
  db: Queryable = getDbPool(),
): Promise<LeaderboardEntry[]> {
  const safeLimit = Math.max(1, Math.min(limit, 200));
  const result = await db.query<Omit<LeaderboardRow, 'rank' | 'scored_predictions_count' | 'total_entries'>>(
    `SELECT u.id AS user_id,
            u.name,
            COALESCE(SUM(p.points), 0)::int AS total_points,
            COUNT(p.id)::int AS predictions_count
     FROM predictions p
     INNER JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name, u.created_at
     ORDER BY total_points DESC, predictions_count DESC, u.created_at ASC
     LIMIT $2`,
    [matchId, safeLimit],
  );

  return result.rows.map((row) => ({
    userId: row.user_id,
    name: row.name,
    totalPoints: row.total_points,
    predictionsCount: row.predictions_count,
  }));
}

/**
 * Queries the match leaderboard with deterministic tie-breaking:
 * 1. total_points DESC
 * 2. scored_predictions_count DESC
 * 3. earliest prediction timestamp (MIN(p.created_at) ASC)
 * 4. user_id ASC
 */
export async function getLeaderboardPage(
  matchId: string,
  options: { limit?: number; offset?: number } = {},
  db: Queryable = getDbPool(),
): Promise<LeaderboardPageResult> {
  const safeLimit = Math.max(1, Math.min(options.limit ?? 50, 100));
  const safeOffset = Math.max(0, options.offset ?? 0);

  const result = await db.query<LeaderboardRow>(
    `WITH ranked AS (
       SELECT u.id AS user_id,
              u.name,
              COALESCE(SUM(p.points), 0)::int AS total_points,
              COUNT(p.id)::int AS predictions_count,
              COUNT(p.id) FILTER (WHERE p.status = 'scored')::int AS scored_predictions_count,
              MIN(p.created_at) AS first_prediction_at
       FROM predictions p
       INNER JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1
       GROUP BY u.id, u.name
     )
     SELECT ROW_NUMBER() OVER (
              ORDER BY total_points DESC,
                       scored_predictions_count DESC,
                       first_prediction_at ASC,
                       user_id ASC
            )::int AS rank,
            user_id,
            name,
            total_points,
            predictions_count,
            scored_predictions_count,
            COUNT(*) OVER()::int AS total_entries
     FROM ranked
     ORDER BY rank ASC
     LIMIT $2 OFFSET $3`,
    [matchId, safeLimit, safeOffset],
  );

  const totalEntries = result.rows[0]?.total_entries ?? 0;

  return {
    totalEntries,
    entries: result.rows.map((row) => ({
      rank: row.rank,
      userId: row.user_id,
      name: row.name,
      totalPoints: row.total_points,
      predictionsCount: row.predictions_count,
      scoredPredictionsCount: row.scored_predictions_count,
    })),
  };
}
