import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { seedDemoData } from '../src/db/seed';
import { persistValidatedDelivery } from '../src/services/deliveryPersistence.service';
import { BallSimulator } from '../src/simulator/ballSimulator';

const hasDatabaseUrl = isDatabaseConfigured();

describe.skipIf(!hasDatabaseUrl)(
  'Module 04 Stage 4.7 - End-to-End Verification & Contract Hardening',
  () => {
    const testMatchId = `test-e2e-m4-${Date.now()}`;
    const createdUserIds: string[] = [];

    beforeAll(async () => {
      await runMigrations();
      await seedDemoData();
      const pool = getDbPool();

      await pool.query(
        `INSERT INTO matches (id, title, status, current_innings)
         VALUES ($1, $2, 'scheduled', 1)`,
        [testMatchId, 'Module 04 E2E Verification Match'],
      );
      await pool.query(
        `INSERT INTO innings (match_id, innings_number, batting_team, bowling_team)
         VALUES
           ($1, 1, 'Metro Strikers', 'Coastal Titans'),
           ($1, 2, 'Coastal Titans', 'Metro Strikers')`,
        [testMatchId],
      );
    }, 25_000);

    afterAll(async () => {
      const pool = getDbPool();
      await pool.query('DELETE FROM matches WHERE id = $1', [testMatchId]);
      if (createdUserIds.length > 0) {
        await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
          createdUserIds,
        ]);
      }
      await closeDbPool();
    }, 20_000);

    it(
      'verifies Module 01-04 contracts: health, auth, simulator -> Supabase -> scoreboard & balls replay API',
      async () => {
        // 1. Verify Module 01 Health contract
        const healthRes = await request(app).get('/api/health');
        expect(healthRes.status).toBe(200);
        expect(healthRes.body).toEqual({ status: 'ok' });

        // 2. Verify Module 03 Auth signup & login contracts
        const email = `e2e-fan-${Date.now()}@example.com`;
        const password = 'E2ePassword123!';
        const signupRes = await request(app).post('/api/auth/signup').send({
          email,
          password,
          name: 'E2E Fan',
        });
        expect(signupRes.status).toBe(201);
        expect(signupRes.body.user.role).toBe('fan');
        expect(JSON.stringify(signupRes.body)).not.toContain('password');
        createdUserIds.push(signupRes.body.user.id as string);

        const loginRes = await request(app).post('/api/auth/login').send({
          email,
          password,
        });
        expect(loginRes.status).toBe(200);
        expect(loginRes.body.token).toEqual(expect.any(String));

        // 3. Drive Simulator with mixed outcomes:
        //    0.75 (four=4), 0.89 (wide=1, illegal), 0.92 (no_ball=1, illegal), 0.40 (single=1), 0.99 (wicket=0)
        const sequenceRands = [0.75, 0.89, 0.92, 0.4, 0.99];
        let randIdx = 0;
        const sim1 = new BallSimulator({
          matchId: testMatchId,
          intervalMs: 60_000,
          maxOvers: 2,
          random: () => sequenceRands[randIdx++] ?? 0.4,
        });

        await sim1.start();
        for (let i = 0; i < sequenceRands.length; i += 1) {
          const stepRes = await sim1.stepOnce();
          expect(stepRes?.ball.seq).toBe(i + 1);
        }
        await sim1.stop();

        // 4. Restart simulator and verify recovery + 1 more delivery (seq = 6)
        const sim2 = new BallSimulator({
          matchId: testMatchId,
          intervalMs: 60_000,
          maxOvers: 2,
          random: () => 0.4, // single
        });
        await sim2.start();
        expect(sim2.getStatus().lastSeq).toBe(5);
        const recoveredStep = await sim2.stepOnce();
        expect(recoveredStep?.ball.seq).toBe(6);
        await sim2.stop();

        // 5. Duplicate idempotencyKey must not double-count
        const dupRes = await persistValidatedDelivery({
          matchId: testMatchId,
          inningsId: recoveredStep!.ball.inningsId,
          striker: recoveredStep!.ball.striker,
          nonStriker: recoveredStep!.ball.nonStriker,
          bowler: recoveredStep!.ball.bowler,
          runsOffBat: 6,
          extras: 0,
          extraType: null,
          wicket: false,
          wicketType: null,
          dismissedPlayer: null,
          idempotencyKey: recoveredStep!.ball.idempotencyKey ?? undefined,
        });
        expect(dupRes.deduplicated).toBe(true);
        expect(dupRes.ball.seq).toBe(6);

        // 6. Verify /api/matches, /balls?since, /scorecard, and /players match DB state
        // Totals: 4 (four) + 1 (wide) + 1 (no-ball) + 1 (single) + 0 (wicket) + 1 (single) = 8 runs
        // Legal balls: 4 (wide and no-ball did NOT increment legalBalls) -> overs "0.4", CRR = 12
        const matchesRes = await request(app).get('/api/matches');
        expect(matchesRes.status).toBe(200);
        expect(
          (matchesRes.body.matches as Array<{ id: string }>).some(
            (m) => m.id === testMatchId,
          ),
        ).toBe(true);

        const scorecardRes = await request(app).get(
          `/api/matches/${testMatchId}/scorecard`,
        );
        expect(scorecardRes.status).toBe(200);
        expect(scorecardRes.body).toMatchObject({
          status: 'live',
          currentInningsNumber: 1,
          latestSeq: 6,
          currentInnings: {
            totalRuns: 8,
            wickets: 1,
            legalBalls: 4,
            overs: '0.4',
            currentRunRate: 12,
          },
        });

        const ballsSince2 = await request(app).get(
          `/api/matches/${testMatchId}/balls?since=2`,
        );
        expect(ballsSince2.status).toBe(200);
        expect(
          (ballsSince2.body.balls as Array<{ seq: number }>).map((b) => b.seq),
        ).toEqual([3, 4, 5, 6]);

        const playersRes = await request(app).get(
          `/api/matches/${testMatchId}/players`,
        );
        expect(playersRes.status).toBe(200);
        expect((playersRes.body.players as unknown[]).length).toBeGreaterThan(0);
      },
      35_000,
    );
  },
);
