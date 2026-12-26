import type { AiCommentaryRecord } from '@krikbuzz/shared';
import { getDbPool, type Queryable } from '../db/client';
import { mapPostgresError } from '../db/errors';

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
