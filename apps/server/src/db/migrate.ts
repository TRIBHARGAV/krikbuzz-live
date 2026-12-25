import fs from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';
import { logger } from '../config/logger';
import { closeDbPool, getDbPool, withTransaction } from './client';

export function resolveMigrationsDir(): string {
  // Both `src/db/migrate.ts` and `dist/db/migrate.js` sit 4 levels below repo root.
  return path.resolve(__dirname, '../../../../database/migrations');
}

export interface MigrationRunResult {
  applied: string[];
  skipped: string[];
}

export async function runMigrations(
  targetPool?: Pool,
  migrationsDir = resolveMigrationsDir(),
): Promise<MigrationRunResult> {
  const pool = targetPool ?? getDbPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const entries = await fs.readdir(migrationsDir);
  const sqlFiles = entries.filter((name) => name.endsWith('.sql')).sort();

  const existingResult = await pool.query<{ filename: string }>(
    'SELECT filename FROM schema_migrations',
  );
  const alreadyApplied = new Set(existingResult.rows.map((row) => row.filename));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const filename of sqlFiles) {
    if (alreadyApplied.has(filename)) {
      skipped.push(filename);
      continue;
    }

    const filePath = path.join(migrationsDir, filename);
    const sql = await fs.readFile(filePath, 'utf8');

    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (filename) VALUES ($1)',
        [filename],
      );
    }, pool);

    applied.push(filename);
  }

  return { applied, skipped };
}

async function main(): Promise<void> {
  try {
    const result = await runMigrations();
    logger.info(
      { applied: result.applied, skipped: result.skipped },
      'Database migrations completed',
    );
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : err },
      'Database migration failed',
    );
    process.exitCode = 1;
  } finally {
    await closeDbPool();
  }
}

if (require.main === module) {
  void main();
}
