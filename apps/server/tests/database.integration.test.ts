import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { DatabaseConflictError } from '../src/db/errors';
import { runMigrations } from '../src/db/migrate';
import { seedDemoData } from '../src/db/seed';
import { saveAiCommentary } from '../src/repositories/aiCommentary.repository';
import { findBallsAfterSeq, saveBall } from '../src/repositories/balls.repository';
import { findInningsByMatchAndNumber } from '../src/repositories/innings.repository';
import { findDemoMatch } from '../src/repositories/matches.repository';
import { createPrediction } from '../src/repositories/predictions.repository';
import { createUser } from '../src/repositories/users.repository';

const hasDatabaseUrl = isDatabaseConfigured();

describe.skipIf(!hasDatabaseUrl)(
  'Module 02 - Supabase PostgreSQL Integration Tests',
  () => {
    beforeAll(async () => {
      await runMigrations();
      await seedDemoData();
    }, 20_000);

    afterAll(async () => {
      await closeDbPool();
    });

    it(
      'runs seedDemoData idempotently without duplicating demo match, innings, or players',
      async () => {
        const first = await seedDemoData();
        const second = await seedDemoData();

        expect(first.matchId).toBe('demo');
        expect(second.inningsCount).toBe(2);
        expect(second.playersCount).toBe(12);

        const demoMatch = await findDemoMatch();
        expect(demoMatch?.id).toBe('demo');
      },
      20_000,
    );

    it(
      'enforces unique ball sequence, prediction uniqueness, and AI commentary uniqueness in PostgreSQL',
      async () => {
      const pool = getDbPool();
      const innings1 = await findInningsByMatchAndNumber('demo', 1);
      expect(innings1).not.toBeNull();

      const testEmail = `test-fan-${Date.now()}@example.com`;
      const user = await createUser({
        email: testEmail,
        passwordHash: 'test-hash-not-real',
        name: 'Integration Test Fan',
      });

      const seqRes = await pool.query<{ next_seq: number }>(
        'SELECT (COALESCE(MAX(seq), 0) + 1)::int AS next_seq FROM balls WHERE match_id = $1',
        ['demo'],
      );
      const testSeq = seqRes.rows[0]?.next_seq ?? 1;

      try {
        const savedBall = await saveBall({
          matchId: 'demo',
          inningsId: innings1!.id,
          seq: testSeq,
          overNumber: 1,
          ballNumber: 1,
          striker: 'Aarav Mehta (Demo)',
          nonStriker: 'Rohan Kulkarni (Demo)',
          bowler: 'Kunal Chatterjee (Demo)',
          runsOffBat: 4,
          extras: 0,
          extraType: null,
          wicket: false,
          wicketType: null,
          dismissedPlayer: null,
          commentary: 'Integration test ball',
        });
        expect(savedBall.seq).toBe(testSeq);

        const replay = await findBallsAfterSeq('demo', testSeq - 1);
        expect(replay.some((b) => b.seq === testSeq)).toBe(true);

        // Duplicate sequence rejected
        await expect(
          saveBall({
            matchId: 'demo',
            inningsId: innings1!.id,
            seq: testSeq,
            overNumber: 1,
            ballNumber: 2,
            striker: 'Aarav Mehta (Demo)',
            nonStriker: 'Rohan Kulkarni (Demo)',
            bowler: 'Kunal Chatterjee (Demo)',
            runsOffBat: 0,
            extras: 0,
            extraType: null,
            wicket: false,
            wicketType: null,
            dismissedPlayer: null,
          }),
        ).rejects.toBeInstanceOf(DatabaseConflictError);

        // Duplicate prediction rejected
        await createPrediction({
          matchId: 'demo',
          userId: user.id,
          inningsNumber: 1,
          overNumber: 1,
          bucket: '6-10',
        });
        await expect(
          createPrediction({
            matchId: 'demo',
            userId: user.id,
            inningsNumber: 1,
            overNumber: 1,
            bucket: '11+',
          }),
        ).rejects.toBeInstanceOf(DatabaseConflictError);

        // Duplicate AI commentary rejected
        await saveAiCommentary({
          matchId: 'demo',
          ballSeq: testSeq,
          commentary: 'First AI commentary for test ball.',
        });
        await expect(
          saveAiCommentary({
            matchId: 'demo',
            ballSeq: testSeq,
            commentary: 'Duplicate AI commentary for test ball.',
          }),
        ).rejects.toBeInstanceOf(DatabaseConflictError);
      } finally {
        await pool.query('DELETE FROM balls WHERE match_id = $1 AND seq = $2', [
          'demo',
          testSeq,
        ]);
        await pool.query(
          `UPDATE innings
           SET total_runs = GREATEST(0, total_runs - 4),
               legal_balls = GREATEST(0, legal_balls - 1)
           WHERE id = $1`,
          [innings1!.id],
        );
        await pool.query('DELETE FROM users WHERE id = $1', [user.id]);
      }
    }, 20_000);
  },
);
