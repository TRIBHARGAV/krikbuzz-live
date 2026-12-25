import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  MatchLeaderboardResponse,
  ScoreOverResponse,
  WsServerMessage,
} from '@krikbuzz/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { app } from '../src/app';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { persistValidatedDelivery } from '../src/services/deliveryPersistence.service';
import { getMatchReplayDeliveries } from '../src/services/deliveryReplay.service';
import { setOnOverScoredListener } from '../src/services/prediction.service';
import { signAccessToken } from '../src/utils/jwt';
import { createWebSocketHub, type WebSocketHub } from '../src/websocket/wsHub';

const hasDatabaseUrl = isDatabaseConfigured();

function createMessageQueue(ws: WebSocket) {
  const queue: WsServerMessage[] = [];
  const waiters: Array<(msg: WsServerMessage) => void> = [];

  ws.on('message', (data) => {
    const parsed = JSON.parse(data.toString()) as WsServerMessage;
    const waiter = waiters.shift();
    if (waiter) {
      waiter(parsed);
    } else {
      queue.push(parsed);
    }
  });

  return {
    next(): Promise<WsServerMessage> {
      const queued = queue.shift();
      if (queued) {
        return Promise.resolve(queued);
      }
      return new Promise((resolve) => waiters.push(resolve));
    },
  };
}

describe.skipIf(!hasDatabaseUrl)(
  'Module 06 Stage 6.2 - Leaderboard & Real-Time WS Integration Tests',
  () => {
    const testMatchId = `test-lb-6-2-${Date.now()}`;
    const emptyMatchId = `test-lb-empty-${Date.now()}`;
    let testInningsId = '';
    const createdUserIds: string[] = [];
    let userA: { userId: string; token: string };
    let userB: { userId: string; token: string };
    let userC: { userId: string; token: string };
    let adminUser: { userId: string; token: string };
    let server: http.Server;
    let hub: WebSocketHub;
    let wsUrl = '';

    async function createTestUser(name: string, role: 'fan' | 'admin') {
      const pool = getDbPool();
      const email = `lb-${name.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
      const res = await pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, '$2a$10$dummyhashfortestingonly000000000000000000000000000', $2, $3)
         RETURNING id`,
        [email, name, role],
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
         VALUES ($1, 'Stage 6.2 Leaderboard Match', 'live', 1),
                ($2, 'Stage 6.2 Empty Leaderboard Match', 'scheduled', 1)`,
        [testMatchId, emptyMatchId],
      );

      const innRes = await pool.query<{ id: string }>(
        `INSERT INTO innings (match_id, innings_number, batting_team, bowling_team)
         VALUES ($1, 1, 'Metro Strikers', 'Coastal Titans')
         RETURNING id`,
        [testMatchId],
      );
      testInningsId = innRes.rows[0]!.id;

      userA = await createTestUser('Alpha Fan', 'fan');
      userB = await createTestUser('Beta Fan', 'fan');
      userC = await createTestUser('Gamma Fan', 'fan');
      adminUser = await createTestUser('LB Admin', 'admin');

      server = http.createServer(app);
      hub = createWebSocketHub({
        heartbeatIntervalMs: 0,
        replayFetcher: (matchId, lastSeq) =>
          getMatchReplayDeliveries(matchId, lastSeq),
      }).attach(server);

      setOnOverScoredListener((result) => {
        hub.broadcastPredictionOverScored(result);
      });

      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      );
      const { port } = server.address() as AddressInfo;
      wsUrl = `ws://127.0.0.1:${port}/ws`;
    }, 25_000);

    afterAll(async () => {
      setOnOverScoredListener(null);
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      const pool = getDbPool();
      await pool.query('DELETE FROM matches WHERE id IN ($1, $2)', [
        testMatchId,
        emptyMatchId,
      ]);
      if (createdUserIds.length > 0) {
        await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
          createdUserIds,
        ]);
      }
      await closeDbPool();
    }, 20_000);

    it('ranks leaderboard deterministically with tie-breaking, paginates, emits prediction_over_scored once post-commit, and preserves WS replay', async () => {
      // 1. Unknown match -> 404
      const missingRes = await request(server).get(
        '/api/predictions/does-not-exist/leaderboard',
      );
      expect(missingRes.status).toBe(404);

      // 2. Empty leaderboard -> 200 with []
      const emptyRes = await request(server).get(
        `/api/predictions/${emptyMatchId}/leaderboard`,
      );
      expect(emptyRes.status).toBe(200);
      expect(emptyRes.body as MatchLeaderboardResponse).toEqual({
        matchId: emptyMatchId,
        leaderboard: [],
        pagination: {
          limit: 50,
          offset: 0,
          totalEntries: 0,
          hasMore: false,
        },
      });

      // 3. Submit predictions for over 1:
      //    userB submits '0-5' first (3 pts)
      //    userC submits '11+' second (3 pts -> tied on points & scoredCount with userB, loses on earlier prediction time)
      //    userA submits '6-10' (10 pts -> rank 1)
      await request(server)
        .post('/api/predictions')
        .set('Authorization', `Bearer ${userB.token}`)
        .send({
          matchId: testMatchId,
          inningsNumber: 1,
          overNumber: 1,
          bucket: '0-5',
        });

      await request(server)
        .post('/api/predictions')
        .set('Authorization', `Bearer ${userC.token}`)
        .send({
          matchId: testMatchId,
          inningsNumber: 1,
          overNumber: 1,
          bucket: '11+',
        });

      await request(server)
        .post('/api/predictions')
        .set('Authorization', `Bearer ${userA.token}`)
        .send({
          matchId: testMatchId,
          inningsNumber: 1,
          overNumber: 1,
          bucket: '6-10',
        });

      // 4. Connect WS client and subscribe to testMatchId
      const ws = new WebSocket(wsUrl);
      const mq = createMessageQueue(ws);
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
      expect((await mq.next()).type).toBe('connected');
      ws.send(JSON.stringify({ type: 'subscribe', matchId: testMatchId }));
      expect((await mq.next()).type).toBe('subscribed');

      // 5. Scoring an incomplete over must fail (409) and NOT emit WS event
      const failedScoreRes = await request(server)
        .post(`/api/predictions/${testMatchId}/score`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ inningsNumber: 1, overNumber: 1 });
      expect(failedScoreRes.status).toBe(409);

      // 6. Bowl 6 legal balls totaling 8 runs ('6-10')
      const overRuns = [2, 1, 1, 0, 4, 0] as const;
      for (let i = 0; i < overRuns.length; i += 1) {
        const persisted = await persistValidatedDelivery({
          matchId: testMatchId,
          inningsId: testInningsId,
          striker: 'Batter 1',
          nonStriker: 'Batter 2',
          bowler: 'Bowler 1',
          runsOffBat: overRuns[i]!,
          extras: 0,
          extraType: null,
          wicket: false,
          wicketType: null,
          dismissedPlayer: null,
          idempotencyKey: `${testMatchId}-ball-${i + 1}`,
        });
        hub.broadcastBallDelivery(persisted);
        const ballMsg = await mq.next();
        expect(ballMsg.type).toBe('ball_delivery');
      }

      // 7. Score over 1 -> emits prediction_over_scored once
      const scoreRes = await request(server)
        .post(`/api/predictions/${testMatchId}/score`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ inningsNumber: 1, overNumber: 1 });
      expect(scoreRes.status).toBe(200);
      expect(scoreRes.body as ScoreOverResponse).toMatchObject({
        actualRuns: 8,
        actualBucket: '6-10',
        scoredCount: 3,
        totalPointsAwarded: 16,
      });

      const wsScoredMsg = await mq.next();
      expect(wsScoredMsg).toEqual({
        type: 'prediction_over_scored',
        matchId: testMatchId,
        inningsNumber: 1,
        overNumber: 1,
        actualRuns: 8,
        actualBucket: '6-10',
        scoredCount: 3,
        totalPointsAwarded: 16,
        leaderboardUpdated: true,
      });

      // 8. Duplicate scoring must NOT emit a second prediction_over_scored event
      const repeatScoreRes = await request(server)
        .post(`/api/predictions/${testMatchId}/score`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ inningsNumber: 1, overNumber: 1 });
      expect(repeatScoreRes.status).toBe(200);
      expect((repeatScoreRes.body as ScoreOverResponse).scoredCount).toBe(0);

      ws.send(JSON.stringify({ type: 'ping', clientTime: 42 }));
      expect((await mq.next()).type).toBe('pong');

      // 9. Verify leaderboard ranking, tie-breaking (userB before userC), and no private fields
      const lbPage1Res = await request(server).get(
        `/api/predictions/${testMatchId}/leaderboard?limit=2&offset=0`,
      );
      expect(lbPage1Res.status).toBe(200);
      const page1 = lbPage1Res.body as MatchLeaderboardResponse;
      expect(page1.pagination).toEqual({
        limit: 2,
        offset: 0,
        totalEntries: 3,
        hasMore: true,
      });
      expect(page1.leaderboard).toEqual([
        {
          rank: 1,
          userId: userA.userId,
          name: 'Alpha Fan',
          totalPoints: 10,
          predictionsCount: 1,
          scoredPredictionsCount: 1,
        },
        {
          rank: 2,
          userId: userB.userId,
          name: 'Beta Fan',
          totalPoints: 3,
          predictionsCount: 1,
          scoredPredictionsCount: 1,
        },
      ]);
      expect(page1.leaderboard[0]).not.toHaveProperty('email');
      expect(page1.leaderboard[0]).not.toHaveProperty('passwordHash');

      const lbPage2Res = await request(server).get(
        `/api/predictions/${testMatchId}/leaderboard?limit=2&offset=2`,
      );
      expect(lbPage2Res.status).toBe(200);
      const page2 = lbPage2Res.body as MatchLeaderboardResponse;
      expect(page2.pagination).toEqual({
        limit: 2,
        offset: 2,
        totalEntries: 3,
        hasMore: false,
      });
      expect(page2.leaderboard).toEqual([
        {
          rank: 3,
          userId: userC.userId,
          name: 'Gamma Fan',
          totalPoints: 3,
          predictionsCount: 1,
          scoredPredictionsCount: 1,
        },
      ]);

      // 10. Verify sequence replay still works cleanly
      const replayWs = new WebSocket(wsUrl);
      const replayMq = createMessageQueue(replayWs);
      await new Promise<void>((resolve, reject) => {
        replayWs.once('open', () => resolve());
        replayWs.once('error', reject);
      });
      expect((await replayMq.next()).type).toBe('connected');
      replayWs.send(
        JSON.stringify({ type: 'subscribe', matchId: testMatchId, lastSeq: 4 }),
      );
      expect((await replayMq.next()).type).toBe('subscribed');
      expect(await replayMq.next()).toMatchObject({
        type: 'ball_delivery',
        seq: 5,
      });
      expect(await replayMq.next()).toMatchObject({
        type: 'ball_delivery',
        seq: 6,
      });
      expect(await replayMq.next()).toEqual({
        type: 'replay_complete',
        matchId: testMatchId,
        fromSeq: 4,
        toSeq: 6,
        replayedCount: 2,
      });

      ws.close();
      replayWs.close();
    }, 30_000);
  },
);
