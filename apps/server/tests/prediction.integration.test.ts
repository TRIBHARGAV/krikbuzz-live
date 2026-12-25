import type {
  MatchOverPredictionsResponse,
  MatchPredictionStatsResponse,
  ScoreOverResponse,
  SubmitPredictionResponse,
  UserPredictionsResponse,
} from '@krikbuzz/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { persistValidatedDelivery } from '../src/services/deliveryPersistence.service';
import { signAccessToken } from '../src/utils/jwt';

const hasDatabaseUrl = isDatabaseConfigured();

describe.skipIf(!hasDatabaseUrl)(
  'Module 06 Stage 6.1 - Prediction Supabase Integration Tests',
  () => {
    const testMatchId = `test-pred-6-1-${Date.now()}`;
    let testInningsId = '';
    const createdUserIds: string[] = [];
    let fan1Token = '';
    let fan2Token = '';
    let fan3Token = '';
    let adminToken = '';

    async function createTestUser(emailPrefix: string, role: 'fan' | 'admin') {
      const pool = getDbPool();
      const email = `${emailPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
      const res = await pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, '$2a$10$dummyhashfortestingonly000000000000000000000000000', $2, $3)
         RETURNING id`,
        [email, `${emailPrefix} User`, role],
      );
      const userId = res.rows[0]!.id;
      createdUserIds.push(userId);
      return {
        userId,
        token: signAccessToken({ userId, role }),
      };
    }

    beforeAll(async () => {
      await runMigrations();
      const pool = getDbPool();

      await pool.query(
        `INSERT INTO matches (id, title, status, current_innings)
         VALUES ($1, 'Stage 6.1 Prediction Integration Match', 'live', 1)`,
        [testMatchId],
      );
      const innRes = await pool.query<{ id: string }>(
        `INSERT INTO innings (match_id, innings_number, batting_team, bowling_team)
         VALUES ($1, 1, 'Metro Strikers', 'Coastal Titans')
         RETURNING id`,
        [testMatchId],
      );
      testInningsId = innRes.rows[0]!.id;

      fan1Token = (await createTestUser('pred-fan1', 'fan')).token;
      fan2Token = (await createTestUser('pred-fan2', 'fan')).token;
      fan3Token = (await createTestUser('pred-fan3', 'fan')).token;
      adminToken = (await createTestUser('pred-admin', 'admin')).token;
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

    it('validates match/innings, blocks duplicates & concurrent duplicates, enforces over lock, retrieves predictions/stats, and scores overs idempotently', async () => {
      // 1. Missing match -> 404
      const missingMatchRes = await request(app)
        .post('/api/predictions')
        .set('Authorization', `Bearer ${fan1Token}`)
        .send({
          matchId: 'nonexistent-match-xyz',
          inningsNumber: 1,
          overNumber: 1,
          bucket: '6-10',
        });
      expect(missingMatchRes.status).toBe(404);

      // 2. Missing innings -> 400
      const missingInningsRes = await request(app)
        .post('/api/predictions')
        .set('Authorization', `Bearer ${fan1Token}`)
        .send({
          matchId: testMatchId,
          inningsNumber: 2,
          overNumber: 1,
          bucket: '6-10',
        });
      expect(missingInningsRes.status).toBe(400);

      // 3. Valid predictions for over 1 from 3 fans:
      //    fan1: '6-10' (exact), fan2: '0-5' (adjacent), fan3: '11+' (adjacent)
      const submit1 = await request(app)
        .post('/api/predictions')
        .set('Authorization', `Bearer ${fan1Token}`)
        .send({
          matchId: testMatchId,
          inningsNumber: 1,
          overNumber: 1,
          bucket: '6-10',
        });
      expect(submit1.status).toBe(201);
      const created1 = (submit1.body as SubmitPredictionResponse).prediction;
      expect(created1).toMatchObject({
        matchId: testMatchId,
        inningsNumber: 1,
        overNumber: 1,
        bucket: '6-10',
        points: 0,
        status: 'pending',
        scoredAt: null,
      });

      // 4. Sequential duplicate prediction -> 409
      const dupRes = await request(app)
        .post('/api/predictions')
        .set('Authorization', `Bearer ${fan1Token}`)
        .send({
          matchId: testMatchId,
          inningsNumber: 1,
          overNumber: 1,
          bucket: '0-5',
        });
      expect(dupRes.status).toBe(409);

      // 5. Concurrent duplicate submissions for fan2 on over 1 -> one 201, one 409
      const [concA, concB] = await Promise.all([
        request(app)
          .post('/api/predictions')
          .set('Authorization', `Bearer ${fan2Token}`)
          .send({
            matchId: testMatchId,
            inningsNumber: 1,
            overNumber: 1,
            bucket: '0-5',
          }),
        request(app)
          .post('/api/predictions')
          .set('Authorization', `Bearer ${fan2Token}`)
          .send({
            matchId: testMatchId,
            inningsNumber: 1,
            overNumber: 1,
            bucket: '0-5',
          }),
      ]);
      expect([concA.status, concB.status].sort()).toEqual([201, 409]);

      // fan3 predicts '11+' for over 1
      const submit3 = await request(app)
        .post('/api/predictions')
        .set('Authorization', `Bearer ${fan3Token}`)
        .send({
          matchId: testMatchId,
          inningsNumber: 1,
          overNumber: 1,
          bucket: '11+',
        });
      expect(submit3.status).toBe(201);

      // 6. Retrieve user predictions, over predictions, and stats
      const meRes = await request(app)
        .get(`/api/predictions/me?matchId=${testMatchId}`)
        .set('Authorization', `Bearer ${fan1Token}`);
      expect(meRes.status).toBe(200);
      expect((meRes.body as UserPredictionsResponse).predictions).toHaveLength(1);

      const overRes = await request(app).get(
        `/api/predictions/${testMatchId}/over/1/1`,
      );
      expect(overRes.status).toBe(200);
      expect(
        (overRes.body as MatchOverPredictionsResponse).predictions,
      ).toHaveLength(3);

      const statsRes = await request(app).get(
        `/api/predictions/${testMatchId}/stats?inningsNumber=1&overNumber=1`,
      );
      expect(statsRes.status).toBe(200);
      expect(statsRes.body as MatchPredictionStatsResponse).toMatchObject({
        matchId: testMatchId,
        totalPredictions: 3,
        pendingPredictions: 3,
        scoredPredictions: 0,
        buckets: [
          { bucket: '0-5', count: 1 },
          { bucket: '6-10', count: 1 },
          { bucket: '11+', count: 1 },
        ],
      });

      // 7. Bowl 1 legal ball in over 1 -> over 1 is now locked for new predictions
      await persistValidatedDelivery({
        matchId: testMatchId,
        inningsId: testInningsId,
        striker: 'Batter 1',
        nonStriker: 'Batter 2',
        bowler: 'Bowler 1',
        runsOffBat: 4,
        extras: 0,
        extraType: null,
        wicket: false,
        wicketType: null,
        dismissedPlayer: null,
        idempotencyKey: `${testMatchId}-ball-1`,
      });

      const lockedUser = await createTestUser('pred-locked', 'fan');
      const lockedRes = await request(app)
        .post('/api/predictions')
        .set('Authorization', `Bearer ${lockedUser.token}`)
        .send({
          matchId: testMatchId,
          inningsNumber: 1,
          overNumber: 1,
          bucket: '6-10',
        });
      expect(lockedRes.status).toBe(409);

      // Cannot score an incomplete over yet
      const earlyScoreRes = await request(app)
        .post(`/api/predictions/${testMatchId}/score`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ inningsNumber: 1, overNumber: 1 });
      expect(earlyScoreRes.status).toBe(409);

      // 8. Bowl remaining 5 legal balls in over 1 (4 + 1 + 1 + 1 + 0 + 1 = 8 runs -> '6-10')
      const remainingRuns = [1, 1, 1, 0, 1] as const;
      for (let idx = 0; idx < remainingRuns.length; idx += 1) {
        await persistValidatedDelivery({
          matchId: testMatchId,
          inningsId: testInningsId,
          striker: 'Batter 1',
          nonStriker: 'Batter 2',
          bowler: 'Bowler 1',
          runsOffBat: remainingRuns[idx]!,
          extras: 0,
          extraType: null,
          wicket: false,
          wicketType: null,
          dismissedPlayer: null,
          idempotencyKey: `${testMatchId}-ball-${idx + 2}`,
        });
      }

      // 9. Score over 1 -> fan1 ('6-10') gets 10, fan2 ('0-5') gets 3, fan3 ('11+') gets 3 => total 16
      const scoreRes = await request(app)
        .post(`/api/predictions/${testMatchId}/score`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ inningsNumber: 1, overNumber: 1 });
      expect(scoreRes.status).toBe(200);
      expect(scoreRes.body as ScoreOverResponse).toEqual({
        matchId: testMatchId,
        inningsNumber: 1,
        overNumber: 1,
        actualRuns: 8,
        actualBucket: '6-10',
        scoredCount: 3,
        totalPointsAwarded: 16,
      });

      // 10. Duplicate scoring prevention: scoring over 1 again awards 0 additional points
      const repeatScoreRes = await request(app)
        .post(`/api/predictions/${testMatchId}/score`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ inningsNumber: 1, overNumber: 1 });
      expect(repeatScoreRes.status).toBe(200);
      expect(repeatScoreRes.body as ScoreOverResponse).toEqual({
        matchId: testMatchId,
        inningsNumber: 1,
        overNumber: 1,
        actualRuns: 8,
        actualBucket: '6-10',
        scoredCount: 0,
        totalPointsAwarded: 0,
      });

      // Confirm fan1's prediction is marked scored with 10 points
      const meAfterRes = await request(app)
        .get(`/api/predictions/me?matchId=${testMatchId}`)
        .set('Authorization', `Bearer ${fan1Token}`);
      expect(meAfterRes.status).toBe(200);
      expect((meAfterRes.body as UserPredictionsResponse).predictions[0]).toMatchObject({
        points: 10,
        status: 'scored',
      });
    }, 30_000);
  },
);
