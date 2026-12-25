import type { MatchRecord, MatchStatus } from '@krikbuzz/shared';
import { getDbPool, type Queryable } from '../db/client';

interface MatchRow {
  id: string;
  title: string;
  status: MatchStatus;
  current_innings: number;
  created_at: Date | string;
  updated_at: Date | string;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapMatch(row: MatchRow): MatchRecord {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    currentInnings: row.current_innings,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

export async function findMatchById(
  matchId: string,
  db: Queryable = getDbPool(),
): Promise<MatchRecord | null> {
  const result = await db.query<MatchRow>(
    `SELECT id, title, status, current_innings, created_at, updated_at
     FROM matches
     WHERE id = $1`,
    [matchId],
  );
  const row = result.rows[0];
  return row ? mapMatch(row) : null;
}

export async function findDemoMatch(
  db: Queryable = getDbPool(),
): Promise<MatchRecord | null> {
  return findMatchById('demo', db);
}

export async function listMatches(
  db: Queryable = getDbPool(),
): Promise<MatchRecord[]> {
  const result = await db.query<MatchRow>(
    `SELECT id, title, status, current_innings, created_at, updated_at
     FROM matches
     ORDER BY created_at DESC`,
  );
  return result.rows.map(mapMatch);
}
