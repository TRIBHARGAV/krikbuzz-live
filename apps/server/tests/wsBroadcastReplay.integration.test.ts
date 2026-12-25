import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { WsServerMessage } from '@krikbuzz/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { persistValidatedDelivery } from '../src/services/deliveryPersistence.service';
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

describe.skipIf(!hasDatabaseUrl)(
  'Module 05 Stage 5.2 - Live Supabase Broadcast & Replay Integration Tests',
  () => {
    const testMatchId = `test-ws-5-2-${Date.now()}`;
    let testInningsId = '';
    let server: http.Server;
    let hub: WebSocketHub;
    let wsUrl = '';

    beforeAll(async () => {
      await runMigrations();
      const pool = getDbPool();

      await pool.query(
        `INSERT INTO matches (id, title, status, current_innings)
         VALUES ($1, $2, 'scheduled', 1)`,
        [testMatchId, 'Stage 5.2 WebSocket Integration Match'],
      );
      const innRes = await pool.query<{ id: string }>(
        `INSERT INTO innings (match_id, innings_number, batting_team, bowling_team)
         VALUES ($1, 1, 'Metro Strikers', 'Coastal Titans')
         RETURNING id`,
        [testMatchId],
      );
      testInningsId = innRes.rows[0]!.id;

      server = http.createServer((_req, res) => {
        res.statusCode = 200;
        res.end('ok');
      });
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
      await pool.query('DELETE FROM matches WHERE id = $1', [testMatchId]);
      await closeDbPool();
    }, 20_000);

    it(
      'broadcasts committed simulator deliveries, skips rolled-back writes, and replays missed balls in order from Supabase',
      async () => {
        const liveClient = new WebSocket(wsUrl);
        const liveMq = createMessageQueue(liveClient);
        await new Promise<void>((resolve, reject) => {
          liveClient.once('open', () => resolve());
          liveClient.once('error', reject);
        });
        expect((await liveMq.next()).type).toBe('connected');

        liveClient.send(
          JSON.stringify({ type: 'subscribe', matchId: testMatchId }),
        );
        expect((await liveMq.next()).type).toBe('subscribed');

        const simulator = new BallSimulator({
          matchId: testMatchId,
          intervalMs: 60_000,
          maxOvers: 2,
          random: () => 0.4, // single
          onDelivery: (result) => {
            hub.broadcastBallDelivery(result);
          },
        });

        // 1. Simulator persists balls 1, 2, 3 -> liveClient receives all 3 automatically
        for (let expectedSeq = 1; expectedSeq <= 3; expectedSeq += 1) {
          const persisted = await simulator.stepOnce();
          expect(persisted?.ball.seq).toBe(expectedSeq);

          const wsMsg = await liveMq.next();
          expect(wsMsg).toMatchObject({
            type: 'ball_delivery',
            matchId: testMatchId,
            seq: expectedSeq,
            innings: {
              totalRuns: expectedSeq,
              legalBalls: expectedSeq,
            },
          });
        }

        // 2. Rolled-back transaction must NOT broadcast
        await expect(
          persistValidatedDelivery(
            {
              matchId: testMatchId,
              inningsId: testInningsId,
              striker: 'Metro Strikers Batter 1 (Demo)',
              nonStriker: 'Metro Strikers Batter 2 (Demo)',
              bowler: 'Coastal Titans Bowler 1 (Demo)',
              runsOffBat: 6,
              extras: 0,
              extraType: null,
              wicket: false,
              wicketType: null,
              dismissedPlayer: null,
              idempotencyKey: `${testMatchId}-rollback`,
            },
            {
              beforeCommitHook: async () => {
                throw new Error('Forced rollback');
              },
            },
          ),
        ).rejects.toThrow('Forced rollback');

        liveClient.send(JSON.stringify({ type: 'ping' }));
        expect((await liveMq.next()).type).toBe('pong');

        // 3. Reconnecting client subscribes with lastSeq=1 -> receives seq 2, 3, then replay_complete
        const reconnectClient = new WebSocket(wsUrl);
        const reconnectMq = createMessageQueue(reconnectClient);
        await new Promise<void>((resolve, reject) => {
          reconnectClient.once('open', () => resolve());
          reconnectClient.once('error', reject);
        });
        expect((await reconnectMq.next()).type).toBe('connected');

        reconnectClient.send(
          JSON.stringify({
            type: 'subscribe',
            matchId: testMatchId,
            lastSeq: 1,
          }),
        );
        expect(await reconnectMq.next()).toEqual({
          type: 'subscribed',
          matchId: testMatchId,
          lastSeq: 1,
        });

        const replay2 = await reconnectMq.next();
        const replay3 = await reconnectMq.next();
        const replayDone = await reconnectMq.next();

        expect(replay2).toMatchObject({
          type: 'ball_delivery',
          seq: 2,
          innings: { totalRuns: 2, legalBalls: 2 },
        });
        expect(replay3).toMatchObject({
          type: 'ball_delivery',
          seq: 3,
          innings: { totalRuns: 3, legalBalls: 3 },
        });
        expect(replayDone).toEqual({
          type: 'replay_complete',
          matchId: testMatchId,
          fromSeq: 1,
          toSeq: 3,
          replayedCount: 2,
        });

        // 4. Next live delivery (seq=4) reaches both liveClient and reconnectClient
        await simulator.stepOnce();
        expect(await liveMq.next()).toMatchObject({
          type: 'ball_delivery',
          seq: 4,
        });
        expect(await reconnectMq.next()).toMatchObject({
          type: 'ball_delivery',
          seq: 4,
        });

        liveClient.close();
        reconnectClient.close();
      },
      30_000,
    );
  },
);
