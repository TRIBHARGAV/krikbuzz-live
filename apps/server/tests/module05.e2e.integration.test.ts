import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  MatchBallsResponse,
  MatchScorecardResponse,
  WsServerMessage,
} from '@krikbuzz/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { app } from '../src/app';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { getMatchReplayDeliveries } from '../src/services/deliveryReplay.service';
import { BallSimulator } from '../src/simulator/ballSimulator';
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

async function openClient(wsUrl: string): Promise<{
  ws: WebSocket;
  mq: ReturnType<typeof createMessageQueue>;
}> {
  const ws = new WebSocket(wsUrl);
  const mq = createMessageQueue(ws);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  const connectedMsg = await mq.next();
  expect(connectedMsg.type).toBe('connected');
  return { ws, mq };
}

describe.skipIf(!hasDatabaseUrl)(
  'Module 05 Stage 5.4 - Full E2E Real-Time Pipeline & Hardening Tests',
  () => {
    const primaryMatchId = `test-e2e-05-a-${Date.now()}`;
    const otherMatchId = `test-e2e-05-b-${Date.now()}`;
    let server: http.Server;
    let hub: WebSocketHub;
    let wsUrl = '';

    beforeAll(async () => {
      await runMigrations();
      const pool = getDbPool();

      await pool.query(
        `INSERT INTO matches (id, title, status, current_innings)
         VALUES ($1, $2, 'scheduled', 1), ($3, $4, 'scheduled', 1)`,
        [
          primaryMatchId,
          'Stage 5.4 E2E Primary Match',
          otherMatchId,
          'Stage 5.4 E2E Isolated Match',
        ],
      );

      await pool.query(
        `INSERT INTO innings (match_id, innings_number, batting_team, bowling_team)
         VALUES ($1, 1, 'Metro Strikers', 'Coastal Titans'),
                ($2, 1, 'Northern Royals', 'Southern Knights')`,
        [primaryMatchId, otherMatchId],
      );

      server = http.createServer(app);
      hub = createWebSocketHub({
        heartbeatIntervalMs: 0,
        replayFetcher: (matchId, lastSeq) =>
          getMatchReplayDeliveries(matchId, lastSeq),
      }).attach(server);

      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      );
      const { port } = server.address() as AddressInfo;
      wsUrl = `ws://127.0.0.1:${port}/ws`;
    }, 25_000);

    afterAll(async () => {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      const pool = getDbPool();
      await pool.query('DELETE FROM matches WHERE id IN ($1, $2)', [
        primaryMatchId,
        otherMatchId,
      ]);
      await closeDbPool();
    }, 20_000);

    it(
      'verifies Simulator -> PostgreSQL -> WebSocket multi-client broadcast -> room isolation -> lastSeq replay -> REST scorecard consistency -> graceful close',
      async () => {
        const clientA1 = await openClient(wsUrl);
        const clientA2 = await openClient(wsUrl);
        const clientB = await openClient(wsUrl);

        clientA1.ws.send(
          JSON.stringify({ type: 'subscribe', matchId: primaryMatchId }),
        );
        clientA2.ws.send(
          JSON.stringify({ type: 'subscribe', matchId: primaryMatchId }),
        );
        clientB.ws.send(
          JSON.stringify({ type: 'subscribe', matchId: otherMatchId }),
        );

        expect(await clientA1.mq.next()).toEqual({
          type: 'subscribed',
          matchId: primaryMatchId,
        });
        expect(await clientA2.mq.next()).toEqual({
          type: 'subscribed',
          matchId: primaryMatchId,
        });
        expect(await clientB.mq.next()).toEqual({
          type: 'subscribed',
          matchId: otherMatchId,
        });

        // Use sequence of random values:
        // 0.89 -> wide (illegal delivery, +1 run, 0 legal balls)
        // 0.40 -> single (legal delivery, +1 run, 1 legal ball)
        // 0.75 -> four (legal delivery, +4 runs, 1 legal ball)
        // 0.84 -> six (legal delivery, +6 runs, 1 legal ball)
        const rolls = [0.89, 0.4, 0.75, 0.84];
        let rollIdx = 0;

        const simulator = new BallSimulator({
          matchId: primaryMatchId,
          intervalMs: 60_000,
          maxOvers: 2,
          random: () => rolls[rollIdx++] ?? 0.4,
          onDelivery: (result) => {
            hub.broadcastBallDelivery(result);
          },
        });

        // 1. Bowl delivery seq=1 (wide) -> both A1 and A2 receive it
        const d1 = await simulator.stepOnce();
        expect(d1?.ball.seq).toBe(1);
        expect(d1?.ball.isLegalDelivery).toBe(false);

        const msgA1_1 = await clientA1.mq.next();
        const msgA2_1 = await clientA2.mq.next();
        expect(msgA1_1).toMatchObject({
          type: 'ball_delivery',
          matchId: primaryMatchId,
          seq: 1,
          innings: { totalRuns: 1, legalBalls: 0, overs: '0.0' },
        });
        expect(msgA2_1).toEqual(msgA1_1);

        // 2. Disconnect clientA2 temporarily while simulator bowls seq=2 and seq=3
        clientA2.ws.close();
        await new Promise<void>((resolve) => {
          if (clientA2.ws.readyState === WebSocket.CLOSED) {
            resolve();
          } else {
            clientA2.ws.once('close', () => resolve());
          }
        });

        const d2 = await simulator.stepOnce();
        const d3 = await simulator.stepOnce();
        expect(d2?.ball.seq).toBe(2);
        expect(d3?.ball.seq).toBe(3);

        const msgA1_2 = await clientA1.mq.next();
        const msgA1_3 = await clientA1.mq.next();
        expect(msgA1_2).toMatchObject({
          type: 'ball_delivery',
          seq: 2,
          innings: { totalRuns: 2, legalBalls: 1, overs: '0.1' },
        });
        expect(msgA1_3).toMatchObject({
          type: 'ball_delivery',
          seq: 3,
          innings: { totalRuns: 6, legalBalls: 2, overs: '0.2' },
        });

        // 3. Reconnect clientA2 with lastSeq=1 -> receives seq=2, seq=3, then replay_complete
        const clientA2Reconnected = await openClient(wsUrl);
        clientA2Reconnected.ws.send(
          JSON.stringify({
            type: 'subscribe',
            matchId: primaryMatchId,
            lastSeq: 1,
          }),
        );
        expect(await clientA2Reconnected.mq.next()).toEqual({
          type: 'subscribed',
          matchId: primaryMatchId,
          lastSeq: 1,
        });
        expect(await clientA2Reconnected.mq.next()).toMatchObject({
          type: 'ball_delivery',
          seq: 2,
        });
        expect(await clientA2Reconnected.mq.next()).toMatchObject({
          type: 'ball_delivery',
          seq: 3,
        });
        expect(await clientA2Reconnected.mq.next()).toEqual({
          type: 'replay_complete',
          matchId: primaryMatchId,
          fromSeq: 1,
          toSeq: 3,
          replayedCount: 2,
        });

        // 4. Bowl seq=4 -> both clientA1 and clientA2Reconnected receive live delivery
        const d4 = await simulator.stepOnce();
        expect(d4?.ball.seq).toBe(4);
        expect(await clientA1.mq.next()).toMatchObject({
          type: 'ball_delivery',
          seq: 4,
          innings: { totalRuns: 12, legalBalls: 3, overs: '0.3', currentRunRate: 24 },
        });
        expect(await clientA2Reconnected.mq.next()).toMatchObject({
          type: 'ball_delivery',
          seq: 4,
          innings: { totalRuns: 12, legalBalls: 3, overs: '0.3', currentRunRate: 24 },
        });

        // 5. Broadcast match_status update -> reaches primaryMatchId subscribers only
        const sentStatusCount = hub.broadcastToMatch(primaryMatchId, {
          type: 'match_status',
          matchId: primaryMatchId,
          status: 'live',
          currentInnings: 1,
        });
        expect(sentStatusCount).toBe(2);
        expect(await clientA1.mq.next()).toEqual({
          type: 'match_status',
          matchId: primaryMatchId,
          status: 'live',
          currentInnings: 1,
        });
        expect(await clientA2Reconnected.mq.next()).toEqual({
          type: 'match_status',
          matchId: primaryMatchId,
          status: 'live',
          currentInnings: 1,
        });

        // 6. Verify room isolation: clientB (otherMatchId) received nothing from primaryMatchId
        clientB.ws.send(JSON.stringify({ type: 'ping', clientTime: 12345 }));
        expect(await clientB.mq.next()).toMatchObject({
          type: 'pong',
          clientTime: 12345,
        });

        // 7. Verify REST API scorecard & balls?since= match PostgreSQL & WebSocket totals
        const scorecardRes = await request(server).get(
          `/api/matches/${primaryMatchId}/scorecard`,
        );
        expect(scorecardRes.status).toBe(200);
        const scorecard = scorecardRes.body as MatchScorecardResponse;
        expect(scorecard.latestSeq).toBe(4);
        expect(scorecard.currentInnings).toMatchObject({
          totalRuns: 12,
          wickets: 0,
          legalBalls: 3,
          overs: '0.3',
          currentRunRate: 24,
        });

        const ballsRes = await request(server).get(
          `/api/matches/${primaryMatchId}/balls?since=1`,
        );
        expect(ballsRes.status).toBe(200);
        const ballsBody = ballsRes.body as MatchBallsResponse;
        expect(ballsBody.balls.map((b) => b.seq)).toEqual([2, 3, 4]);

        // 8. Verify health endpoint contract remains exact
        const healthRes = await request(server).get('/api/health');
        expect(healthRes.status).toBe(200);
        expect(healthRes.body).toEqual({ status: 'ok' });

        clientA1.ws.close();
        clientA2Reconnected.ws.close();
        clientB.ws.close();
      },
      30_000,
    );
  },
);
