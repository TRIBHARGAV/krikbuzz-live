import type { AiCommentaryRecord, ExtraType, WicketType } from '@krikbuzz/shared';
import { getDbPool, type Queryable } from '../db/client';
import { mapPostgresError } from '../db/errors';
import { calculateRunRate, formatOvers } from '../services/cricketScoring';
import type { PersistDeliveryResult } from '../services/deliveryPersistence.service';

interface AiCommentaryRow {
  id: string;
  match_id: string;
  ball_seq: number;
  commentary: string;
  created_at: Date | string;
}

export interface SaveAiCommentaryInput {
  matchId: string;
  ballSeq: number;
  commentary: string;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapAiCommentary(row: AiCommentaryRow): AiCommentaryRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    ballSeq: row.ball_seq,
    commentary: row.commentary,
    createdAt: toIsoString(row.created_at),
  };
}

export async function saveAiCommentary(
  input: SaveAiCommentaryInput,
  db: Queryable = getDbPool(),
): Promise<AiCommentaryRecord> {
  try {
    const result = await db.query<AiCommentaryRow>(
      `INSERT INTO ai_commentary (match_id, ball_seq, commentary)
       VALUES ($1, $2, $3)
       RETURNING id, match_id, ball_seq, commentary, created_at`,
      [input.matchId, input.ballSeq, input.commentary.trim()],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('Failed to save AI commentary');
    }
    return mapAiCommentary(row);
  } catch (err) {
    return mapPostgresError(err);
  }
}

export interface SaveAiCommentaryIdempotentResult {
  record: AiCommentaryRecord;
  inserted: boolean;
}

/**
 * Inserts AI commentary once per `(match_id, ball_seq)`. On conflict, returns
 * the existing record with `inserted: false` so retries never duplicate rows.
 */
export async function saveAiCommentaryIdempotent(
  input: SaveAiCommentaryInput,
  db: Queryable = getDbPool(),
): Promise<SaveAiCommentaryIdempotentResult> {
  const result = await db.query<AiCommentaryRow>(
    `INSERT INTO ai_commentary (match_id, ball_seq, commentary)
     VALUES ($1, $2, $3)
     ON CONFLICT (match_id, ball_seq) DO NOTHING
     RETURNING id, match_id, ball_seq, commentary, created_at`,
    [input.matchId, input.ballSeq, input.commentary.trim()],
  );

  const insertedRow = result.rows[0];
  if (insertedRow) {
    return {
      record: mapAiCommentary(insertedRow),
      inserted: true,
    };
  }

  const existing = await findAiCommentaryByBall(input.matchId, input.ballSeq, db);
  if (!existing) {
    throw new Error('AI commentary conflict occurred but existing record was not found');
  }
  return {
    record: existing,
    inserted: false,
  };
}

export async function findAiCommentaryByBall(
  matchId: string,
  ballSeq: number,
  db: Queryable = getDbPool(),
): Promise<AiCommentaryRecord | null> {
  const result = await db.query<AiCommentaryRow>(
    `SELECT id, match_id, ball_seq, commentary, created_at
     FROM ai_commentary
     WHERE match_id = $1 AND ball_seq = $2`,
    [matchId, ballSeq],
  );
  const row = result.rows[0];
  return row ? mapAiCommentary(row) : null;
}

export async function findAiCommentaryByMatch(
  matchId: string,
  limit = 50,
  db: Queryable = getDbPool(),
): Promise<AiCommentaryRecord[]> {
  const safeLimit = Math.max(1, Math.min(limit, 200));
  const result = await db.query<AiCommentaryRow>(
    `SELECT id, match_id, ball_seq, commentary, created_at
     FROM ai_commentary
     WHERE match_id = $1
     ORDER BY ball_seq DESC
     LIMIT $2`,
    [matchId, safeLimit],
  );
  return result.rows.map(mapAiCommentary);
}

interface MissingCommentaryBallRow {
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
  created_at: Date | string;
  innings_number: number;
  batting_team: string;
  bowling_team: string;
  innings_total_runs: number;
  innings_wickets: number;
  innings_legal_balls: number;
  innings_created_at: Date | string;
}

/**
 * Finds persisted deliveries across all match cycles that do not yet have an
 * `ai_commentary` row, prioritizing the newest cycle while recovering older cycles.
 */
export async function findMissingCommentaryDeliveries(
  matchId: string,
  limit = 5,
  db: Queryable = getDbPool(),
): Promise<PersistDeliveryResult[]> {
  const safeLimit = Math.max(1, Math.min(limit, 25));
  const result = await db.query<MissingCommentaryBallRow>(
    `SELECT b.id, b.match_id, b.innings_id, b.seq, b.over_number, b.ball_number,
            b.striker, b.non_striker, b.bowler, b.runs_off_bat, b.extras, b.extra_type,
            b.total_runs, b.is_legal_delivery, b.wicket, b.wicket_type,
            b.dismissed_player, b.commentary, b.created_at,
            i.innings_number, i.batting_team, i.bowling_team,
            i.total_runs AS innings_total_runs, i.wickets AS innings_wickets,
            i.legal_balls AS innings_legal_balls, i.created_at AS innings_created_at
     FROM balls b
     INNER JOIN innings i ON i.id = b.innings_id
     LEFT JOIN ai_commentary ac
       ON ac.match_id = b.match_id AND ac.ball_seq = b.seq
     WHERE b.match_id = $1
       AND ac.id IS NULL
     ORDER BY b.cycle_id DESC, b.seq ASC
     LIMIT $2`,
    [matchId, safeLimit],
  );

  return result.rows.map((row) => ({
    deduplicated: false,
    ball: {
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
      createdAt: toIsoString(row.created_at),
    },
    innings: {
      id: row.innings_id,
      matchId: row.match_id,
      inningsNumber: row.innings_number,
      battingTeam: row.batting_team,
      bowlingTeam: row.bowling_team,
      totalRuns: row.innings_total_runs,
      wickets: row.innings_wickets,
      legalBalls: row.innings_legal_balls,
      runsOffBat: 0,
      extras: 0,
      overs: formatOvers(row.innings_legal_balls),
      currentRunRate: calculateRunRate(
        row.innings_total_runs,
        row.innings_legal_balls,
      ),
      inningsCompleted: false,
      createdAt: toIsoString(row.innings_created_at),
    },
  }));
}
