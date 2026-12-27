import type {
  BallRecord,
  ExtraType,
  InningsScoringState,
  WicketType,
} from '@krikbuzz/shared';
import type { Pool, PoolClient } from 'pg';
import { withTransaction } from '../db/client';
import { mapPostgresError } from '../db/errors';
import {
  findBallByIdempotencyKey,
  mapBall,
} from '../repositories/balls.repository';
import { AppError } from '../utils/AppError';
import {
  applyValidatedDelivery,
  createInningsState,
  getNextDeliveryPosition,
  validateDelivery,
} from './cricketScoring';

export interface PersistDeliveryInput {
  matchId: string;
  inningsId: string;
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
  idempotencyKey?: string;
}

export interface PersistDeliveryOptions {
  pool?: Pool;
  maxOvers?: number;
  markCompleted?: boolean;
  /**
   * Optional hook invoked inside the transaction after writes and before COMMIT.
   * Useful for deterministic rollback testing.
   */
  beforeCommitHook?: (client: PoolClient) => Promise<void>;
}

export interface PersistDeliveryResult {
  ball: BallRecord;
  innings: InningsScoringState;
  deduplicated: boolean;
}

interface LockedInningsRow {
  id: string;
  match_id: string;
  cycle_id: number;
  innings_number: number;
  total_runs: number;
  wickets: number;
  legal_balls: number;
}

interface InningsExtrasSumsRow {
  runs_off_bat: number;
  extras: number;
}

/**
 * Persists a single validated cricket delivery and updates innings totals atomically
 * inside a PostgreSQL transaction using `SELECT ... FOR UPDATE` row locking.
 */
export async function persistValidatedDelivery(
  input: PersistDeliveryInput,
  options: PersistDeliveryOptions = {},
): Promise<PersistDeliveryResult> {
  const normalizedKey = input.idempotencyKey?.trim() || undefined;

  return withTransaction(async (client) => {
    try {
      // 1. Lock parent match and target innings rows in consistent order to serialize
      // sequence allocation and innings score updates across concurrent writers.
      const matchLock = await client.query<{ id: string; current_cycle_id: number }>(
        'SELECT id, current_cycle_id FROM matches WHERE id = $1 FOR UPDATE',
        [input.matchId],
      );
      const lockedMatch = matchLock.rows[0];
      if (!lockedMatch) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${input.matchId}" not found`);
      }

      const inningsLock = await client.query<LockedInningsRow>(
        `SELECT id, match_id, cycle_id, innings_number, total_runs, wickets, legal_balls
         FROM innings
         WHERE id = $1 AND match_id = $2
         FOR UPDATE`,
        [input.inningsId, input.matchId],
      );
      const lockedInnings = inningsLock.rows[0];
      if (!lockedInnings) {
        throw new AppError(
          404,
          'INNINGS_NOT_FOUND',
          `Innings "${input.inningsId}" not found for match "${input.matchId}"`,
        );
      }

      if (lockedInnings.cycle_id !== lockedMatch.current_cycle_id) {
        throw new AppError(
          409,
          'STALE_MATCH_CYCLE',
          `Innings "${input.inningsId}" belongs to historical cycle ${lockedInnings.cycle_id}, not active cycle ${lockedMatch.current_cycle_id}`,
        );
      }

      const sumsRes = await client.query<InningsExtrasSumsRow>(
        `SELECT COALESCE(SUM(runs_off_bat), 0)::int AS runs_off_bat,
                COALESCE(SUM(extras), 0)::int AS extras
         FROM balls
         WHERE innings_id = $1`,
        [lockedInnings.id],
      );
      const sums = sumsRes.rows[0] ?? { runs_off_bat: 0, extras: 0 };

      const currentState = createInningsState(
        {
          totalRuns: lockedInnings.total_runs,
          wickets: lockedInnings.wickets,
          legalBalls: lockedInnings.legal_balls,
          runsOffBat: sums.runs_off_bat,
          extras: sums.extras,
        },
        { maxOvers: options.maxOvers },
      );

      // 2. Idempotency check under the transaction lock: return existing delivery cleanly.
      if (normalizedKey) {
        const existingBall = await findBallByIdempotencyKey(
          input.matchId,
          normalizedKey,
          client,
        );
        if (existingBall) {
          return {
            ball: existingBall,
            innings: currentState,
            deduplicated: true,
          };
        }
      }

      // 3. Validate and apply the delivery using the pure Stage 4.1/4.2 scoring engine.
      const validated = validateDelivery(input);
      const nextState = applyValidatedDelivery(currentState, validated, {
        maxOvers: options.maxOvers,
        markCompleted: options.markCompleted,
      });
      const position = getNextDeliveryPosition(
        currentState.legalBalls,
        validated.isLegalDelivery,
      );

      // 4. Allocate the next strictly increasing sequence number for this match.
      const seqRes = await client.query<{ next_seq: number }>(
        `SELECT (COALESCE(MAX(seq), 0) + 1)::int AS next_seq
         FROM balls
         WHERE match_id = $1`,
        [input.matchId],
      );
      const nextSeq = seqRes.rows[0]?.next_seq ?? 1;

      // 5. Insert the permanent ball delivery record tagged with the active cycle_id.
      const insertedBallRes = await client.query<Parameters<typeof mapBall>[0]>(
        `INSERT INTO balls (
           match_id, innings_id, cycle_id, seq, over_number, ball_number,
           striker, non_striker, bowler, runs_off_bat, extras, extra_type,
           total_runs, is_legal_delivery, wicket, wicket_type,
           dismissed_player, commentary, idempotency_key
         )
         VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10, $11, $12,
           $13, $14, $15, $16,
           $17, $18, $19
         )
         RETURNING id, match_id, innings_id, seq, over_number, ball_number,
                   striker, non_striker, bowler, runs_off_bat, extras, extra_type,
                   total_runs, is_legal_delivery, wicket, wicket_type,
                   dismissed_player, commentary, idempotency_key, created_at`,
        [
          input.matchId,
          input.inningsId,
          lockedInnings.cycle_id,
          nextSeq,
          position.overNumber,
          position.ballNumber,
          input.striker.trim(),
          input.nonStriker.trim(),
          input.bowler.trim(),
          validated.runsOffBat,
          validated.extras,
          validated.extraType,
          validated.totalRuns,
          validated.isLegalDelivery,
          validated.wicket,
          validated.wicketType,
          validated.dismissedPlayer,
          input.commentary ?? '',
          normalizedKey ?? null,
        ],
      );
      const insertedBall = insertedBallRes.rows[0];
      if (!insertedBall) {
        throw new Error('Failed to insert ball record');
      }

      // 6. Update innings aggregate totals.
      await client.query(
        `UPDATE innings
         SET total_runs = $1,
             wickets = $2,
             legal_balls = $3
         WHERE id = $4 AND match_id = $5`,
        [
          nextState.totalRuns,
          nextState.wickets,
          nextState.legalBalls,
          lockedInnings.id,
          input.matchId,
        ],
      );

      if (options.beforeCommitHook) {
        await options.beforeCommitHook(client);
      }

      return {
        ball: mapBall(insertedBall),
        innings: nextState,
        deduplicated: false,
      };
    } catch (err) {
      return mapPostgresError(err);
    }
  }, options.pool);
}
