import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { seedDemoData } from '../src/db/seed';
import { persistValidatedDelivery } from '../src/services/deliveryPersistence.service';

const hasDatabaseUrl = isDatabaseConfigured();

describe.skipIf(!hasDatabaseUrl)(
  'Module 04 Stage 4.6 - Match & Scoreboard Read APIs Supabase Integration Tests',
  () => {
    const testMatchId = `test-read-${Date.now()}`;
    let testInningsId = '';

    beforeAll(async () => {
      await runMigrations();
      await seedDemoData();
      const pool = getDbPool();

      await pool.query(
        `INSERT INTO matches (id, title, status, current_innings)
         VALUES ($1, $2, 'live', 1)`,
        [testMatchId, 'Stage 4.6 Read API Test Match'],
      );

      const inningsRes = await pool.query<{ id: string }>(
        `INSERT INTO innings (match_id, innings_number, batting_team, bowling_team)
         VALUES ($1, 1, 'Metro Strikers', 'Coastal Titans')
         RETURNING id`,
        [testMatchId],
      );
      testInningsId = inningsRes.rows[0]!.id;

      // Persist 3 deliveries: 4 runs, 1 wide, 1 wicket
      await persistValidatedDelivery({
        matchId: testMatchId,
        inningsId: testInningsId,
        striker: 'Aarav Mehta (Demo)',
        nonStriker: 'Rohan Kulkarni (Demo)',
        bowler: 'Kunal Chatterjee (Demo)',
        runsOffBat: 4,
        extras: 0,
        extraType: null,
        wicket: false,
        wicketType: null,
        dismissedPlayer: null,
        idempotencyKey: `${testMatchId}-1`,
      });

      await persistValidatedDelivery({
        matchId: testMatchId,
        inningsId: testInningsId,
        striker: 'Aarav Mehta (Demo)',
        nonStriker: 'Rohan Kulkarni (Demo)',
        bowler: 'Kunal Chatterjee (Demo)',
        runsOffBat: 0,
        extras: 1,
        extraType: 'wide',
        wicket: false,
        wicketType: null,
        dismissedPlayer: null,
        idempotencyKey: `${testMatchId}-2`,
      });

      await persistValidatedDelivery({
        matchId: testMatchId,
        inningsId: testInningsId,
        striker: 'Aarav Mehta (Demo)',
        nonStriker: 'Rohan Kulkarni (Demo)',
        bowler: 'Kunal Chatterjee (Demo)',
        runsOffBat: 0,
        extras: 0,
        extraType: null,
        wicket: true,
        wicketType: 'bowled',
        dismissedPlayer: 'Aarav Mehta (Demo)',
        idempotencyKey: `${testMatchId}-3`,
      });
    }, 25_000);

    afterAll(async () => {
      const pool = getDbPool();
      await pool.query('DELETE FROM matches WHERE id = $1', [testMatchId]);
      await closeDbPool();
    }, 20_000);

    it(
      'serves /api/matches, /api/matches/:id, /balls?since, /scorecard, and /players against Supabase',
      async () => {
        const listRes = await request(app).get('/api/matches');
        expect(listRes.status).toBe(200);
        expect(
          (listRes.body.matches as Array<{ id: string }>).some(
            (m) => m.id === testMatchId,
          ),
        ).toBe(true);

        const detailRes = await request(app).get(`/api/matches/${testMatchId}`);
        expect(detailRes.status).toBe(200);
        expect(detailRes.body.match.id).toBe(testMatchId);
        expect(detailRes.body.innings[0]).toMatchObject({
          totalRuns: 5,
          wickets: 1,
          legalBalls: 2,
          overs: '0.2',
        });

        const ballsSince1 = await request(app).get(
          `/api/matches/${testMatchId}/balls?since=1`,
        );
        expect(ballsSince1.status).toBe(200);
        expect(
          (ballsSince1.body.balls as Array<{ seq: number }>).map((b) => b.seq),
        ).toEqual([2, 3]);

        const scorecardRes = await request(app).get(
          `/api/matches/${testMatchId}/scorecard`,
        );
        expect(scorecardRes.status).toBe(200);
        expect(scorecardRes.body).toMatchObject({
          status: 'live',
          currentInningsNumber: 1,
          latestSeq: 3,
          currentInnings: {
            totalRuns: 5,
            wickets: 1,
            overs: '0.2',
            currentRunRate: 15,
            battingTeam: 'Metro Strikers',
            bowlingTeam: 'Coastal Titans',
          },
        });

        const playersRes = await request(app).get(
          `/api/matches/${testMatchId}/players`,
        );
        expect(playersRes.status).toBe(200);
        const aarav = (
          playersRes.body.players as Array<{
            name: string;
            batting: { runs: number; ballsFaced: number; fours: number; isOut: boolean };
          }>
        ).find((p) => p.name === 'Aarav Mehta (Demo)');
        expect(aarav?.batting).toEqual({
          runs: 4,
          ballsFaced: 2,
          fours: 1,
          sixes: 0,
          isOut: true,
        });

        const kunal = (
          playersRes.body.players as Array<{
            name: string;
            bowling: { legalBalls: number; overs: string; runsConceded: number; wickets: number };
          }>
        ).find((p) => p.name === 'Kunal Chatterjee (Demo)');
        expect(kunal?.bowling).toEqual({
          legalBalls: 2,
          overs: '0.2',
          runsConceded: 5,
          wickets: 1,
        });

        const notFoundRes = await request(app).get(
          '/api/matches/does-not-exist/scorecard',
        );
        expect(notFoundRes.status).toBe(404);
      },
      25_000,
    );
  },
);
