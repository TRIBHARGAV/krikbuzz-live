import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { findBallsAfterSeq } from '../src/repositories/balls.repository';
import { findInningsByMatchId } from '../src/repositories/innings.repository';
import { findMatchById } from '../src/repositories/matches.repository';
import { BallSimulator } from '../src/simulator/ballSimulator';

const hasDatabaseUrl = isDatabaseConfigured();

describe('Module 09 - Health & Simulator Observability Endpoints', () => {
  it('preserves GET /api/health exact {"status":"ok"} contract', async () => {
    const app = createApp();
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('exposes GET /api/health/simulator with non-sensitive simulator status', async () => {
    const app = createApp();
    const res = await request(app).get('/api/health/simulator');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      autoStartEnabled: expect.any(Boolean),
      simulator: {
        matchId: 'demo',
        running: expect.any(Boolean),
        lockHeld: expect.any(Boolean),
        lastSeq: expect.any(Number),
        deliveriesProcessed: expect.any(Number),
      },
    });
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('postgres://');
    expect(serialized).not.toContain('postgresql://');
  });
});

describe.skipIf(!hasDatabaseUrl)(
  'Module 09 - Always-Live Continuous Simulator Integration Tests',
  () => {
    const testMatchId = `test-mod09-${Date.now()}`;

    beforeAll(async () => {
      await runMigrations();
      const pool = getDbPool();

      await pool.query(
        `INSERT INTO matches (id, title, status, current_innings)
         VALUES ($1, $2, 'scheduled', 1)`,
        [testMatchId, 'Module 09 Continuous Simulator Test Match'],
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
    }, 30_000);

    it(
      'prevents duplicate workers via PostgreSQL advisory lock and recovers cleanly after lock release',
      async () => {
        const pool = getDbPool();
        const rivalClient = await pool.connect();

        try {
          // Simulate another backend worker holding the PostgreSQL session advisory lock
          const lockRes = await rivalClient.query<{ acquired: boolean }>(
            `SELECT pg_try_advisory_lock(hashtext('krikbuzz_simulator:' || $1)) AS acquired`,
            [testMatchId],
          );
          expect(lockRes.rows[0]?.acquired).toBe(true);

          const sim = new BallSimulator({
            matchId: testMatchId,
            intervalMs: 100,
            maxOvers: 1,
            loopOnComplete: true,
            random: () => 0.4,
          });

          await expect(sim.start()).rejects.toMatchObject({
            statusCode: 409,
            code: 'SIMULATOR_ALREADY_RUNNING',
          });
          expect(sim.getStatus().running).toBe(false);
          expect(sim.getStatus().lockHeld).toBe(false);

          // Simulate Worker A releasing lock on shutdown
          await rivalClient.query(
            `SELECT pg_advisory_unlock(hashtext('krikbuzz_simulator:' || $1))`,
            [testMatchId],
          );

          await sim.start();
          expect(sim.getStatus().running).toBe(true);
          expect(sim.getStatus().lockHeld).toBe(true);

          // In-process duplicate start is also rejected
          const duplicateSim = new BallSimulator({
            matchId: testMatchId,
            intervalMs: 100,
            maxOvers: 1,
            loopOnComplete: true,
          });
          await expect(duplicateSim.start()).rejects.toMatchObject({
            statusCode: 409,
            code: 'SIMULATOR_ALREADY_RUNNING',
          });

          await sim.stop();
          expect(sim.getStatus().running).toBe(false);
          expect(sim.getStatus().lockHeld).toBe(false);
        } finally {
          rivalClient.release();
        }
      },
      20_000,
    );

    it(
      'runs continuously across match cycle completion without resetting sequence numbers',
      async () => {
        const emittedSeqs: number[] = [];
        const sim = new BallSimulator({
          matchId: testMatchId,
          intervalMs: 60_000,
          maxOvers: 1,
          loopOnComplete: true,
          random: () => 0.4, // 1 run, legal delivery
          onDelivery: (result) => {
            emittedSeqs.push(result.ball.seq);
          },
        });

        await sim.start();
        try {
          // Bowl 12 legal deliveries (2 innings * 1 over * 6 balls) to complete cycle 1
          for (let i = 0; i < 12; i += 1) {
            const res = await sim.stepOnce();
            expect(res).not.toBeNull();
            expect(res?.ball.seq).toBe(i + 1);
          }

          // After 12th ball, loopOnComplete should keep match live and reset to innings 1
          const matchAfterCycle = await findMatchById(testMatchId);
          expect(matchAfterCycle?.status).toBe('live');
          expect(matchAfterCycle?.currentInnings).toBe(1);

          const inningsAfterCycle = await findInningsByMatchId(testMatchId);
          expect(inningsAfterCycle[0]?.totalRuns).toBe(0);
          expect(inningsAfterCycle[0]?.legalBalls).toBe(0);
          expect(inningsAfterCycle[1]?.totalRuns).toBe(0);
          expect(inningsAfterCycle[1]?.legalBalls).toBe(0);

          // Next delivery in cycle 2 must continue monotonically at seq = 13
          const cycle2FirstBall = await sim.stepOnce();
          expect(cycle2FirstBall?.ball.seq).toBe(13);
          expect(sim.getStatus().lastSeq).toBe(13);
          expect(sim.getStatus().running).toBe(true);
        } finally {
          await sim.stop();
        }

        // Verify persisted balls have strictly ascending seq 1..13
        const persistedBalls = await findBallsAfterSeq(testMatchId, 0);
        expect(persistedBalls.map((b) => b.seq)).toEqual([
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
        ]);
        expect(emittedSeqs.slice(0, 13)).toEqual([
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
        ]);
      },
      45_000,
    );
  },
);
