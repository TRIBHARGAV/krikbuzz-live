import type { BallRecord, ExtraType, WicketType } from '@krikbuzz/shared';
import type { Pool } from 'pg';
import { getDbPool, withTransaction, type Queryable } from '../db/client';
import { DatabaseValidationError, mapPostgresError } from '../db/errors';

interface BallRow {
  id: string;
  match_id: string;
  innings_id: string;
  seq: number;
  over_number: number;
  ball_number: number;
  striker: string;
  non_striker: string;
  bowler: string;
  runs_off_bat: number;
  extras: number;
  extra_type: ExtraType | null;
  total_runs: number;
  is_legal_delivery: boolean;
  wicket: boolean;
  wicket_type: WicketType | null;
  dismissed_player: string | null;
  commentary: string;
  idempotency_key?: string | null;
  created_at: Date | string;
}

export interface SaveBallInput {
  matchId: string;
  inningsId: string;
  seq: number;
  overNumber: number;
  ballNumber: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  extraType: ExtraType | null;
  isLegalDelivery?: boolean;
  wicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  commentary?: string;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function mapBall(row: BallRow): BallRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    inningsId: row.innings_id,
    seq: row.seq,
    overNumber: row.over_number,
    ballNumber: row.ball_number,
    striker: row.striker,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    runsOffBat: row.runs_off_bat,
    extras: row.extras,
    extraType: row.extra_type,
    totalRuns: row.total_runs,
    isLegalDelivery: row.is_legal_delivery,
    wicket: row.wicket,
    wicketType: row.wicket_type,
    dismissedPlayer: row.dismissed_player,
    commentary: row.commentary,
    ...(row.idempotency_key !== undefined
      ? { idempotencyKey: row.idempotency_key }
      : {}),
    createdAt: toIsoString(row.created_at),
  };
}

export function resolveIsLegalDelivery(
  extraType: ExtraType | null,
  explicitFlag?: boolean,
): boolean {
  if (extraType === 'wide' || extraType === 'no_ball') {
    if (explicitFlag === true) {
      throw new DatabaseValidationError(
        'INVALID_DELIVERY_LEGALITY',
        'Wides and no-balls cannot be marked as legal deliveries',
      );
    }
    return false;
  }
  return explicitFlag ?? true;
}

export async function findBallsAfterSeq(
  matchId: string,
  afterSeq: number,
  limit = 200,
  db: Queryable = getDbPool(),
): Promise<BallRecord[]> {
  const safeLimit = Math.max(1, Math.min(limit, 500));
  const result = await db.query<BallRow>(
    `SELECT id, match_id, innings_id, seq, over_number, ball_number,
            striker, non_striker, bowler, runs_off_bat, extras, extra_type,
            total_runs, is_legal_delivery, wicket, wicket_type,
            dismissed_player, commentary, created_at
     FROM balls
     WHERE match_id = $1 AND seq > $2
     ORDER BY seq ASC
     LIMIT $3`,
    [matchId, afterSeq, safeLimit],
  );
  return result.rows.map(mapBall);
}

export async function findBallByIdempotencyKey(
  matchId: string,
  idempotencyKey: string,
  db: Queryable = getDbPool(),
): Promise<BallRecord | null> {
  const result = await db.query<BallRow>(
    `SELECT id, match_id, innings_id, seq, over_number, ball_number,
            striker, non_striker, bowler, runs_off_bat, extras, extra_type,
            total_runs, is_legal_delivery, wicket, wicket_type,
            dismissed_player, commentary, idempotency_key, created_at
     FROM balls
     WHERE match_id = $1 AND idempotency_key = $2`,
    [matchId, idempotencyKey],
  );
  const row = result.rows[0];
  return row ? mapBall(row) : null;
}

export async function getLatestBallSeq(
  matchId: string,
  db: Queryable = getDbPool(),
): Promise<number> {
  const result = await db.query<{ max_seq: number }>(
    `SELECT COALESCE(MAX(seq), 0)::int AS max_seq
     FROM balls
     WHERE match_id = $1`,
    [matchId],
  );
  return result.rows[0]?.max_seq ?? 0;
}

async function insertBallAndUpdateInnings(
  input: SaveBallInput,
  db: Queryable,
): Promise<BallRecord> {
  const isLegalDelivery = resolveIsLegalDelivery(
    input.extraType,
    input.isLegalDelivery,
  );
  const totalRuns = input.runsOffBat + input.extras;

  try {
    const ballResult = await db.query<BallRow>(
      `INSERT INTO balls (
         match_id, innings_id, seq, over_number, ball_number,
         striker, non_striker, bowler, runs_off_bat, extras, extra_type,
         total_runs, is_legal_delivery, wicket, wicket_type,
         dismissed_player, commentary
       )
       VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8, $9, $10, $11,
         $12, $13, $14, $15,
         $16, $17
       )
       RETURNING id, match_id, innings_id, seq, over_number, ball_number,
                 striker, non_striker, bowler, runs_off_bat, extras, extra_type,
                 total_runs, is_legal_delivery, wicket, wicket_type,
                 dismissed_player, commentary, created_at`,
      [
        input.matchId,
        input.inningsId,
        input.seq,
        input.overNumber,
        input.ballNumber,
        input.striker,
        input.nonStriker,
        input.bowler,
        input.runsOffBat,
        input.extras,
        input.extraType,
        totalRuns,
        isLegalDelivery,
        input.wicket,
        input.wicketType,
        input.dismissedPlayer,
        input.commentary ?? '',
      ],
    );

    const ballRow = ballResult.rows[0];
    if (!ballRow) {
      throw new Error('Failed to insert ball delivery');
    }

    const wicketDelta = input.wicket ? 1 : 0;
    const legalBallDelta = isLegalDelivery ? 1 : 0;

    const inningsUpdate = await db.query(
      `UPDATE innings
       SET total_runs = total_runs + $1,
           wickets = wickets + $2,
           legal_balls = legal_balls + $3
       WHERE id = $4 AND match_id = $5`,
      [totalRuns, wicketDelta, legalBallDelta, input.inningsId, input.matchId],
    );

    if (inningsUpdate.rowCount === 0) {
      throw new DatabaseValidationError(
        'INNINGS_NOT_FOUND',
        'Target innings record was not found for this match',
      );
    }

    return mapBall(ballRow);
  } catch (err) {
    return mapPostgresError(err);
  }
}

/**
 * Persists a ball delivery and updates innings totals atomically.
 * Duplicate `(match_id, seq)` throws `DatabaseConflictError('DUPLICATE_BALL_SEQUENCE')`.
 */
export async function saveBall(
  input: SaveBallInput,
  poolOrClient?: Pool | Queryable,
): Promise<BallRecord> {
  if (poolOrClient && !('connect' in poolOrClient)) {
    return insertBallAndUpdateInnings(input, poolOrClient);
  }

  return withTransaction(
    (client) => insertBallAndUpdateInnings(input, client),
    poolOrClient as Pool | undefined,
  );
}
