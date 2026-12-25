import fs from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';
import { logger } from '../config/logger';
import { closeDbPool, getDbPool, withTransaction } from './client';

export function resolveSeedFilePath(): string {
  return path.resolve(__dirname, '../../../../database/seed.sql');
}

export interface SeedRunResult {
  matchId: string;
  inningsCount: number;
  playersCount: number;
}

/**
 * Executes the idempotent demo seed SQL inside a single PostgreSQL transaction.
 * Safe to run multiple times without creating duplicate matches, innings, or players.
 */
export async function seedDemoData(
  targetPool?: Pool,
  seedFilePath = resolveSeedFilePath(),
): Promise<SeedRunResult> {
  const pool = targetPool ?? getDbPool();
  const seedSql = await fs.readFile(seedFilePath, 'utf8');

  return withTransaction(async (client) => {
    await client.query(seedSql);

    const inningsRes = await client.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM innings WHERE match_id = $1',
      ['demo'],
    );
    const playersRes = await client.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM players WHERE team IN ($1, $2)',
      ['Metro Strikers', 'Coastal Titans'],
    );

    return {
      matchId: 'demo',
      inningsCount: Number(inningsRes.rows[0]?.count ?? 0),
      playersCount: Number(playersRes.rows[0]?.count ?? 0),
    };
  }, pool);
}

async function main(): Promise<void> {
  try {
    const result = await seedDemoData();
    logger.info(result, 'Demo seed completed idempotently');
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : err },
      'Demo seed failed',
    );
    process.exitCode = 1;
  } finally {
    await closeDbPool();
  }
}

if (require.main === module) {
  void main();
}
