import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  BallRecord,
  InningsScoringState,
  WsBallDeliveryMessage,
  WsServerMessage,
} from '@krikbuzz/shared';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import * as deliveryPersistence from '../src/services/deliveryPersistence.service';
import { BallSimulator } from '../src/simulator/ballSimulator';
import {
  createWebSocketHub,
  type WebSocketHub,
  type WebSocketHubOptions,
} from '../src/websocket/wsHub';

function makeBall(matchId: string, seq: number): BallRecord {
  return {
    id: `ball-${matchId}-${seq}`,
    matchId,
    inningsId: 'inn-1',
    seq,
    overNumber: 1,
    ballNumber: seq,
    striker: 'Aarav Mehta (Demo)',
    nonStriker: 'Rohan Kulkarni (Demo)',
    bowler: 'Kunal Chatterjee (Demo)',
    runsOffBat: 4,
    extras: 0,
    extraType: null,
    totalRuns: 4,
    isLegalDelivery: true,
    wicket: false,
    wicketType: null,
    dismissedPlayer: null,
    commentary: `Ball ${seq}`,
    createdAt: new Date().toISOString(),
  };
}

function makeInnings(seq: number): InningsScoringState {
  return {
    totalRuns: seq * 4,
    wickets: 0,
    legalBalls: seq,
    extras: 0,
    runsOffBat: seq * 4,
    overs: `0.${seq}`,
    currentRunRate: 24,
    inningsCompleted: false,
  };
}

function makeDeliveryMsg(
  matchId: string,
  seq: number,
): WsBallDeliveryMessage {
  return {
    type: 'ball_delivery',
    matchId,
    seq,
    ball: makeBall(matchId, seq),
    innings: makeInnings(seq),
  };
}

interface Harness {
  server: http.Server;
  hub: WebSocketHub;
  url: string;
}

async function startHarness(options: WebSocketHubOptions = {}): Promise<Harness> {
  const server = http.createServer((_req, res) => {
    res.statusCode = 200;
    res.end('ok');
  });
  const hub = createWebSocketHub({
    heartbeatIntervalMs: 0,
    ...options,
  }).attach(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, hub, url: `ws://127.0.0.1:${port}/ws` };
}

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

async function connectAndDrainHandshake(url: string) {
  const ws = new WebSocket(url);
  const mq = createMessageQueue(ws);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  const connected = await mq.next();
  expect(connected.type).toBe('connected');
  return { ws, mq };
}

function createMockPool(): Pool {
  const now = new Date().toISOString();
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM matches')) {
        return {
          rows: [
            {
              id: 'demo',
              title: 'Demo',
              status: 'live',
              current_innings: 1,
              created_at: now,
              updated_at: now,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM innings')) {
        return {
          rows: [
            {
              id: 'inn-1',
              match_id: 'demo',
              innings_number: 1,
              batting_team: 'Metro Strikers',
              bowling_team: 'Coastal Titans',
              total_runs: 0,
              wickets: 0,
              legal_balls: 0,
              created_at: now,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as Pool;
}

describe('Module 05 Stage 5.2 - Broadcast & Sequence Replay Unit Tests', () => {
  const harnesses: Harness[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (harnesses.length > 0) {
      const h = harnesses.pop()!;
      await h.hub.close();
      await new Promise<void>((resolve) => h.server.close(() => resolve()));
    }
  });

  it('broadcasts committed deliveries to multiple match subscribers and isolates rooms', async () => {
    const h = await startHarness();
    harnesses.push(h);

    const { ws: sub1, mq: mq1 } = await connectAndDrainHandshake(h.url);
    const { ws: sub2, mq: mq2 } = await connectAndDrainHandshake(h.url);
    const { ws: otherSub, mq: mqOther } = await connectAndDrainHandshake(h.url);

    sub1.send(JSON.stringify({ type: 'subscribe', matchId: 'demo' }));
    sub2.send(JSON.stringify({ type: 'subscribe', matchId: 'demo' }));
    otherSub.send(JSON.stringify({ type: 'subscribe', matchId: 'other-match' }));

    expect((await mq1.next()).type).toBe('subscribed');
    expect((await mq2.next()).type).toBe('subscribed');
    expect((await mqOther.next()).type).toBe('subscribed');

    const sent = h.hub.broadcastBallDelivery({
      ball: makeBall('demo', 1),
      innings: makeInnings(1),
      deduplicated: false,
    });
    expect(sent).toBe(2);

    const msg1 = await mq1.next();
    const msg2 = await mq2.next();
    expect(msg1).toMatchObject({ type: 'ball_delivery', matchId: 'demo', seq: 1 });
    expect(msg2).toMatchObject({ type: 'ball_delivery', matchId: 'demo', seq: 1 });

    // Prove otherSub did not receive 'demo' delivery
    otherSub.send(JSON.stringify({ type: 'ping' }));
    expect((await mqOther.next()).type).toBe('pong');

    sub1.close();
    sub2.close();
    otherSub.close();
  });

  it('never broadcasts when delivery persistence fails or rolls back', async () => {
    const h = await startHarness();
    harnesses.push(h);

    const { ws: sub, mq } = await connectAndDrainHandshake(h.url);
    sub.send(JSON.stringify({ type: 'subscribe', matchId: 'demo' }));
    expect((await mq.next()).type).toBe('subscribed');

    vi.spyOn(deliveryPersistence, 'persistValidatedDelivery').mockRejectedValueOnce(
      new Error('Simulated rollback error'),
    );

    const simulator = new BallSimulator({
      matchId: 'demo',
      pool: createMockPool(),
      onDelivery: (res) => {
        h.hub.broadcastBallDelivery(res);
      },
    });

    await expect(simulator.stepOnce()).rejects.toThrow('Simulated rollback error');

    // Ping confirms no ball_delivery frame was queued prior to pong
    sub.send(JSON.stringify({ type: 'ping' }));
    expect((await mq.next()).type).toBe('pong');
    sub.close();
  });

  it('replays missed deliveries in ascending order before replay_complete and deduplicates concurrent live events', async () => {
    let resolveReplay!: (msgs: WsBallDeliveryMessage[]) => void;
    const replayGate = new Promise<WsBallDeliveryMessage[]>((resolve) => {
      resolveReplay = resolve;
    });

    const h = await startHarness({
      replayFetcher: async (_matchId, lastSeq) => {
        expect(lastSeq).toBe(1);
        return replayGate;
      },
    });
    harnesses.push(h);

    const { ws: sub, mq } = await connectAndDrainHandshake(h.url);
    sub.send(JSON.stringify({ type: 'subscribe', matchId: 'demo', lastSeq: 1 }));
    expect(await mq.next()).toEqual({
      type: 'subscribed',
      matchId: 'demo',
      lastSeq: 1,
    });

    // While replay DB query is still in flight, live deliveries seq=3 (overlap) and seq=4 arrive
    h.hub.broadcastBallDelivery({
      ball: makeBall('demo', 3),
      innings: makeInnings(3),
      deduplicated: false,
    });
    h.hub.broadcastBallDelivery({
      ball: makeBall('demo', 4),
      innings: makeInnings(4),
      deduplicated: false,
    });

    // Complete DB replay with seq=2 and seq=3
    resolveReplay([makeDeliveryMsg('demo', 2), makeDeliveryMsg('demo', 3)]);

    // Expected strict order: ball(2) -> ball(3) -> replay_complete(1->3, count=2) -> buffered ball(4)
    expect(await mq.next()).toMatchObject({ type: 'ball_delivery', seq: 2 });
    expect(await mq.next()).toMatchObject({ type: 'ball_delivery', seq: 3 });
    expect(await mq.next()).toEqual({
      type: 'replay_complete',
      matchId: 'demo',
      fromSeq: 1,
      toSeq: 3,
      replayedCount: 2,
    });
    expect(await mq.next()).toMatchObject({ type: 'ball_delivery', seq: 4 });

    // Subsequent live seq=5 arrives directly
    h.hub.broadcastBallDelivery({
      ball: makeBall('demo', 5),
      innings: makeInnings(5),
      deduplicated: false,
    });
    expect(await mq.next()).toMatchObject({ type: 'ball_delivery', seq: 5 });

    sub.close();
  });

  it('handles empty replay, invalid lastSeq values, and client disconnect during replay cleanly', async () => {
    let releaseSlowReplay!: (msgs: WsBallDeliveryMessage[]) => void;
    const h = await startHarness({
      replayFetcher: async (_matchId, lastSeq) => {
        if (lastSeq === 99) {
          return [];
        }
        return new Promise((resolve) => {
          releaseSlowReplay = resolve;
        });
      },
    });
    harnesses.push(h);

    // 1. Empty replay
    const { ws: sub1, mq: mq1 } = await connectAndDrainHandshake(h.url);
    sub1.send(JSON.stringify({ type: 'subscribe', matchId: 'demo', lastSeq: 99 }));
    expect((await mq1.next()).type).toBe('subscribed');
    expect(await mq1.next()).toEqual({
      type: 'replay_complete',
      matchId: 'demo',
      fromSeq: 99,
      toSeq: 99,
      replayedCount: 0,
    });

    // 2. Invalid sequence values
    sub1.send(JSON.stringify({ type: 'subscribe', matchId: 'demo', lastSeq: -1 }));
    expect(await mq1.next()).toMatchObject({
      type: 'error',
      code: 'INVALID_MESSAGE',
    });

    sub1.send(JSON.stringify({ type: 'subscribe', matchId: 'demo', lastSeq: 1.5 }));
    expect(await mq1.next()).toMatchObject({
      type: 'error',
      code: 'INVALID_MESSAGE',
    });
    sub1.close();

    // 3. Disconnected client during in-flight replay does not throw or leak room membership
    const { ws: sub2, mq: mq2 } = await connectAndDrainHandshake(h.url);
    sub2.send(JSON.stringify({ type: 'subscribe', matchId: 'demo', lastSeq: 0 }));
    expect((await mq2.next()).type).toBe('subscribed');
    sub2.close();

    releaseSlowReplay([makeDeliveryMsg('demo', 1)]);
    await new Promise<void>((resolve) => setTimeout(resolve, 15));
    expect(h.hub.getRoomClientCount('demo')).toBe(0);
  });
});
