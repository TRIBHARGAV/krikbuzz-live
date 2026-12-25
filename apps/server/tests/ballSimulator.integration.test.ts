import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { findBallsAfterSeq } from '../src/repositories/balls.repository';
import { findMatchById } from '../src/repositories/matches.repository';
import { BallSimulator } from '../src/simulator/ballSimulator';

const hasDatabaseUrl = isDatabaseConfigured();

describe.skipIf(!hasDatabaseUrl)(
  'Module 04 Stage 4.4 - Ball Simulator Supabase Integration Tests',
  () => {
    const testMatchId = `test-sim-${Date.now()}`;

    beforeAll(async () => {
      await runMigrations();
      const pool = getDbPool();

      await pool.query(
        `INSERT INTO matches (id, title, status, current_innings)
         VALUES ($1, $2, 'scheduled', 1)`,
        [testMatchId, 'Stage 4.4 Simulator Integration Test Match'],
      );

      await pool.query(
        `INSERT INTO innings (match_id, innings_number, batting_team, bowling_team)
         VALUES
           ($1, 1, 'Metro Strikers', 'Coastal Titans'),
           ($1, 2, 'Coastal Titans', 'Metro Strikers')`,
        [testMatchId],
      );
    }, 20_000);

    afterAll(async () => {
      const pool = getDbPool();
      await pool.query('DELETE FROM matches WHERE id = $1', [testMatchId]);
      await closeDbPool();
    }, 20_000);

    it(
      'persists deliveries, continues sequence across restarts, transitions innings without resetting seq, and completes match',
      async () => {
        // 1-over match (6 legal balls per innings) with deterministic single deliveries (0.4 -> 1 run)
        const sim1 = new BallSimulator({
          matchId: testMatchId,
          intervalMs: 100,
          maxOvers: 1,
          random: () => 0.4,
        });

        // Bowl 3 legal balls in innings 1
        for (let i = 0; i < 3; i += 1) {
          const res = await sim1.stepOnce();
          expect(res?.ball.seq).toBe(i + 1);
          expect(res?.innings.inningsCompleted).toBe(false);
        }

        // Simulate process restart with a fresh BallSimulator instance
        const sim2 = new BallSimulator({
          matchId: testMatchId,
          intervalMs: 100,
          maxOvers: 1,
          random: () => 0.4,
        });

        // Bowl balls 4, 5, 6 -> completes innings 1 and advances match to innings 2
        for (let i = 3; i < 6; i += 1) {
          const res = await sim2.stepOnce();
          expect(res?.ball.seq).toBe(i + 1);
        }

        const midMatch = await findMatchById(testMatchId);
        expect(midMatch?.currentInnings).toBe(2);
        expect(midMatch?.status).toBe('live');

        // Bowl 6 legal balls in innings 2 -> seq must continue 7..12 (never reset to 1!)
        for (let i = 6; i < 12; i += 1) {
          const res = await sim2.stepOnce();
          expect(res?.ball.seq).toBe(i + 1);
        }

        const completedMatch = await findMatchById(testMatchId);
        expect(completedMatch?.status).toBe('completed');

        const allBalls = await findBallsAfterSeq(testMatchId, 0);
        expect(allBalls.map((b) => b.seq)).toEqual([
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
        ]);

        // Completed match must refuse to start again and never generate more balls
        await expect(sim2.start()).rejects.toMatchObject({
          statusCode: 409,
          code: 'MATCH_ALREADY_COMPLETED',
        });
      },
      30_000,
    );

    it(
      'recovers exact striker/non-striker/bowler/seq on restart and enforces PostgreSQL advisory lock across workers',
      async () => {
        const pool = getDbPool();
        const lockTestMatchId = `test-sim-lock-${Date.now()}`;

        await pool.query(
          `INSERT INTO matches (id, title, status, current_innings)
           VALUES ($1, $2, 'scheduled', 1)`,
          [lockTestMatchId, 'Stage 4.5 Lock & Recovery Test'],
        );
        await pool.query(
          `INSERT INTO innings (match_id, innings_number, batting_team, bowling_team)
           VALUES
             ($1, 1, 'Metro Strikers', 'Coastal Titans'),
             ($1, 2, 'Coastal Titans', 'Metro Strikers')`,
          [lockTestMatchId],
        );

        const worker1 = new BallSimulator({
          matchId: lockTestMatchId,
          intervalMs: 60_000,
          maxOvers: 2,
          random: () => 0.4, // single -> rotates strike
        });

        try {
          await worker1.start();
          const firstBall = await worker1.stepOnce();
          expect(firstBall?.ball.seq).toBe(1);
          const expectedLineupAfterBall1 = worker1.getLineup();

          // A second worker with its own connection attempt must be blocked by advisory lock
          const worker2 = new BallSimulator({
            matchId: lockTestMatchId,
            intervalMs: 60_000,
            maxOvers: 2,
          });
          await expect(worker2.start()).rejects.toMatchObject({
            statusCode: 409,
            code: 'SIMULATOR_ALREADY_RUNNING',
          });

          // Stop worker1 (simulating clean shutdown) and restart worker2
          await worker1.stop();
          await worker2.start();
          expect(worker2.getStatus().lastSeq).toBe(1);
          expect(worker2.getLineup()?.striker).toBe(expectedLineupAfterBall1?.striker);
          expect(worker2.getLineup()?.nonStriker).toBe(
            expectedLineupAfterBall1?.nonStriker,
          );
          expect(worker2.getLineup()?.bowler).toBe(expectedLineupAfterBall1?.bowler);

          const secondBall = await worker2.stepOnce();
          expect(secondBall?.ball.seq).toBe(2);
          await worker2.stop();
        } finally {
          await worker1.stop();
          await pool.query('DELETE FROM matches WHERE id = $1', [lockTestMatchId]);
        }
      },
      30_000,
    );
  },
);
