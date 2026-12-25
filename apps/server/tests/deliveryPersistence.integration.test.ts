import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { findBallsAfterSeq } from '../src/repositories/balls.repository';
import { findInningsByMatchAndNumber } from '../src/repositories/innings.repository';
import { persistValidatedDelivery } from '../src/services/deliveryPersistence.service';

const hasDatabaseUrl = isDatabaseConfigured();

describe.skipIf(!hasDatabaseUrl)(
  'Module 04 Stage 4.3 - Delivery Persistence & Transaction Integration Tests',
  () => {
    const testMatchId = `test-stage-4-3-${Date.now()}`;
    let testInningsId = '';

    beforeAll(async () => {
      await runMigrations();
      const pool = getDbPool();

      await pool.query(
        `INSERT INTO matches (id, title, status, current_innings)
         VALUES ($1, $2, 'live', 1)`,
        [testMatchId, 'Stage 4.3 Integration Test Match'],
      );

      const inningsRes = await pool.query<{ id: string }>(
        `INSERT INTO innings (match_id, innings_number, batting_team, bowling_team)
         VALUES ($1, 1, 'Test Strikers', 'Test Titans')
         RETURNING id`,
        [testMatchId],
      );
      testInningsId = inningsRes.rows[0]!.id;
    }, 20_000);

    afterAll(async () => {
      const pool = getDbPool();
      await pool.query('DELETE FROM matches WHERE id = $1', [testMatchId]);
      await closeDbPool();
    }, 20_000);

    it(
      'persists normal, wide, and wicket deliveries, updates innings score, and preserves sequence ordering',
      async () => {
        // 1. Normal delivery (4 runs)
        const normalRes = await persistValidatedDelivery({
          matchId: testMatchId,
          inningsId: testInningsId,
          striker: 'Aarav Mehta',
          nonStriker: 'Rohan Kulkarni',
          bowler: 'Kunal Chatterjee',
          runsOffBat: 4,
          extras: 0,
          extraType: null,
          wicket: false,
          wicketType: null,
          dismissedPlayer: null,
          commentary: 'Crisp four through cover.',
          idempotencyKey: `${testMatchId}-ball-1`,
        });

        expect(normalRes.deduplicated).toBe(false);
        expect(normalRes.ball.seq).toBe(1);
        expect(normalRes.ball.isLegalDelivery).toBe(true);
        expect(normalRes.innings).toMatchObject({
          totalRuns: 4,
          wickets: 0,
          legalBalls: 1,
          overs: '0.1',
        });

        // 2. Wide delivery (1 extra, illegal)
        const wideRes = await persistValidatedDelivery({
          matchId: testMatchId,
          inningsId: testInningsId,
          striker: 'Aarav Mehta',
          nonStriker: 'Rohan Kulkarni',
          bowler: 'Kunal Chatterjee',
          runsOffBat: 0,
          extras: 1,
          extraType: 'wide',
          wicket: false,
          wicketType: null,
          dismissedPlayer: null,
          commentary: 'Wide down the leg side.',
          idempotencyKey: `${testMatchId}-ball-2`,
        });

        expect(wideRes.ball.seq).toBe(2);
        expect(wideRes.ball.isLegalDelivery).toBe(false);
        expect(wideRes.innings).toMatchObject({
          totalRuns: 5,
          wickets: 0,
          legalBalls: 1,
          extras: 1,
          runsOffBat: 4,
          overs: '0.1',
        });

        // 3. Wicket delivery (bowled)
        const wicketRes = await persistValidatedDelivery({
          matchId: testMatchId,
          inningsId: testInningsId,
          striker: 'Aarav Mehta',
          nonStriker: 'Rohan Kulkarni',
          bowler: 'Kunal Chatterjee',
          runsOffBat: 0,
          extras: 0,
          extraType: null,
          wicket: true,
          wicketType: 'bowled',
          dismissedPlayer: 'Aarav Mehta',
          commentary: 'Clean bowled!',
          idempotencyKey: `${testMatchId}-ball-3`,
        });

        expect(wicketRes.ball.seq).toBe(3);
        expect(wicketRes.ball.wicket).toBe(true);
        expect(wicketRes.ball.wicketType).toBe('bowled');
        expect(wicketRes.innings).toMatchObject({
          totalRuns: 5,
          wickets: 1,
          legalBalls: 2,
          overs: '0.2',
        });

        // Verify persisted innings row and sequence ordering
        const persistedInnings = await findInningsByMatchAndNumber(testMatchId, 1);
        expect(persistedInnings).toMatchObject({
          totalRuns: 5,
          wickets: 1,
          legalBalls: 2,
        });

        const balls = await findBallsAfterSeq(testMatchId, 0);
        expect(balls.map((b) => b.seq)).toEqual([1, 2, 3]);
      },
      20_000,
    );

    it(
      'prevents duplicate delivery processing via idempotencyKey',
      async () => {
        const key = `${testMatchId}-idempotent-six`;

        const first = await persistValidatedDelivery({
          matchId: testMatchId,
          inningsId: testInningsId,
          striker: 'Kabir Nair',
          nonStriker: 'Rohan Kulkarni',
          bowler: 'Kunal Chatterjee',
          runsOffBat: 6,
          extras: 0,
          extraType: null,
          wicket: false,
          wicketType: null,
          dismissedPlayer: null,
          idempotencyKey: key,
        });

        const second = await persistValidatedDelivery({
          matchId: testMatchId,
          inningsId: testInningsId,
          striker: 'Kabir Nair',
          nonStriker: 'Rohan Kulkarni',
          bowler: 'Kunal Chatterjee',
          runsOffBat: 6,
          extras: 0,
          extraType: null,
          wicket: false,
          wicketType: null,
          dismissedPlayer: null,
          idempotencyKey: key,
        });

        expect(first.deduplicated).toBe(false);
        expect(second.deduplicated).toBe(true);
        expect(second.ball.id).toBe(first.ball.id);
        expect(second.ball.seq).toBe(first.ball.seq);

        const persistedInnings = await findInningsByMatchAndNumber(testMatchId, 1);
        expect(persistedInnings).toMatchObject({
          totalRuns: 11,
          wickets: 1,
          legalBalls: 3,
        });
      },
      20_000,
    );

    it(
      'rolls back both ball insert and innings update when a failure occurs before commit',
      async () => {
        const beforeInnings = await findInningsByMatchAndNumber(testMatchId, 1);
        const beforeBalls = await findBallsAfterSeq(testMatchId, 0);

        await expect(
          persistValidatedDelivery(
            {
              matchId: testMatchId,
              inningsId: testInningsId,
              striker: 'Kabir Nair',
              nonStriker: 'Rohan Kulkarni',
              bowler: 'Kunal Chatterjee',
              runsOffBat: 4,
              extras: 0,
              extraType: null,
              wicket: false,
              wicketType: null,
              dismissedPlayer: null,
              idempotencyKey: `${testMatchId}-rollback-ball`,
            },
            {
              beforeCommitHook: async () => {
                throw new Error('Simulated post-write failure before commit');
              },
            },
          ),
        ).rejects.toThrow('Simulated post-write failure before commit');

        const afterInnings = await findInningsByMatchAndNumber(testMatchId, 1);
        const afterBalls = await findBallsAfterSeq(testMatchId, 0);

        expect(afterInnings).toEqual(beforeInnings);
        expect(afterBalls).toHaveLength(beforeBalls.length);
      },
      20_000,
    );

    it(
      'serializes concurrent deliveries with SELECT FOR UPDATE without sequence gaps or score corruption',
      async () => {
        const beforeInnings = await findInningsByMatchAndNumber(testMatchId, 1);
        const beforeBalls = await findBallsAfterSeq(testMatchId, 0);
        const startSeq = beforeBalls[beforeBalls.length - 1]?.seq ?? 0;

        const concurrentRuns = [1, 2, 1, 4, 2] as const;
        const results = await Promise.all(
          concurrentRuns.map((runs, idx) =>
            persistValidatedDelivery({
              matchId: testMatchId,
              inningsId: testInningsId,
              striker: 'Kabir Nair',
              nonStriker: 'Rohan Kulkarni',
              bowler: 'Tarun Shetty',
              runsOffBat: runs,
              extras: 0,
              extraType: null,
              wicket: false,
              wicketType: null,
              dismissedPlayer: null,
              idempotencyKey: `${testMatchId}-concurrent-${idx}`,
            }),
          ),
        );

        const allocatedSeqs = results
          .map((r) => r.ball.seq)
          .sort((a, b) => a - b);
        expect(allocatedSeqs).toEqual([
          startSeq + 1,
          startSeq + 2,
          startSeq + 3,
          startSeq + 4,
          startSeq + 5,
        ]);

        const expectedAddedRuns = concurrentRuns.reduce((sum, r) => sum + r, 0);
        const afterInnings = await findInningsByMatchAndNumber(testMatchId, 1);
        expect(afterInnings).toMatchObject({
          totalRuns: beforeInnings!.totalRuns + expectedAddedRuns,
          legalBalls: beforeInnings!.legalBalls + concurrentRuns.length,
        });
      },
      25_000,
    );
  },
);
