import type {
  LeaderboardEntry,
  PredictionBucket,
  PredictionRecord,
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
  created_at: Date | string;
}

interface LeaderboardRow {
  user_id: string;
  name: string;
  total_points: number;
  predictions_count: number;
}

export interface CreatePredictionInput {
  matchId: string;
  userId: string;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucket;
  points?: number;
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
    createdAt: toIsoString(row.created_at),
  };
}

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
       RETURNING id, match_id, user_id, innings_number, over_number, bucket, points, created_at`,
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
    `SELECT id, match_id, user_id, innings_number, over_number, bucket, points, created_at
     FROM predictions
     WHERE match_id = $1 AND innings_number = $2 AND over_number = $3
     ORDER BY created_at ASC`,
    [matchId, inningsNumber, overNumber],
  );
  return result.rows.map(mapPrediction);
}

export async function findUserPredictions(
  matchId: string,
  userId: string,
  db: Queryable = getDbPool(),
): Promise<PredictionRecord[]> {
  const result = await db.query<PredictionRow>(
    `SELECT id, match_id, user_id, innings_number, over_number, bucket, points, created_at
     FROM predictions
     WHERE match_id = $1 AND user_id = $2
     ORDER BY innings_number ASC, over_number ASC`,
    [matchId, userId],
  );
  return result.rows.map(mapPrediction);
}

export async function getLeaderboard(
  matchId: string,
  limit = 50,
  db: Queryable = getDbPool(),
): Promise<LeaderboardEntry[]> {
  const safeLimit = Math.max(1, Math.min(limit, 200));
  const result = await db.query<LeaderboardRow>(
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
