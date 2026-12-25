import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { WsServerMessage } from '@krikbuzz/shared';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { app } from '../src/app';
import { validateLeaderboardQuery } from '../src/validators/prediction.validator';
import { createWebSocketHub } from '../src/websocket/wsHub';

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
    size(): number {
      return queue.length;
    },
  };
}

describe('Module 06 Stage 6.2 - Leaderboard & WS Event Unit Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates leaderboard pagination query parameters', () => {
    expect(validateLeaderboardQuery({})).toEqual({ limit: 50, offset: 0 });
    expect(validateLeaderboardQuery({ limit: '10', offset: '20' })).toEqual({
      limit: 10,
      offset: 20,
    });

    expect(() => validateLeaderboardQuery({ limit: '0' })).toThrow(/limit/i);
    expect(() => validateLeaderboardQuery({ limit: '101' })).toThrow(/limit/i);
    expect(() => validateLeaderboardQuery({ offset: '-1' })).toThrow(/offset/i);
  });

  it('rejects invalid pagination query params at HTTP layer with 400', async () => {
    const res = await request(app).get(
      '/api/predictions/demo/leaderboard?limit=200&offset=-1',
    );
    expect(res.status).toBe(400);
  });

  it('broadcasts prediction_over_scored only to the matching room and skips when scoredCount is 0', async () => {
    const server = http.createServer((_req, res) => {
      res.statusCode = 200;
      res.end('ok');
    });
    const hub = createWebSocketHub({ heartbeatIntervalMs: 0 }).attach(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const wsUrl = `ws://127.0.0.1:${port}/ws`;

    const clientDemo = new WebSocket(wsUrl);
    const mqDemo = createMessageQueue(clientDemo);
    const clientOther = new WebSocket(wsUrl);
    const mqOther = createMessageQueue(clientOther);

    await Promise.all([
      new Promise<void>((r) => clientDemo.once('open', () => r())),
      new Promise<void>((r) => clientOther.once('open', () => r())),
    ]);
    expect((await mqDemo.next()).type).toBe('connected');
    expect((await mqOther.next()).type).toBe('connected');

    clientDemo.send(JSON.stringify({ type: 'subscribe', matchId: 'demo' }));
    clientOther.send(JSON.stringify({ type: 'subscribe', matchId: 'other' }));
    expect((await mqDemo.next()).type).toBe('subscribed');
    expect((await mqOther.next()).type).toBe('subscribed');

    // scoredCount = 0 must NOT emit
    const zeroCount = hub.broadcastPredictionOverScored({
      matchId: 'demo',
      inningsNumber: 1,
      overNumber: 1,
      actualRuns: 8,
      actualBucket: '6-10',
      scoredCount: 0,
      totalPointsAwarded: 0,
    });
    expect(zeroCount).toBe(0);

    // scoredCount > 0 emits prediction_over_scored to 'demo' only
    const sentCount = hub.broadcastPredictionOverScored({
      matchId: 'demo',
      inningsNumber: 1,
      overNumber: 1,
      actualRuns: 8,
      actualBucket: '6-10',
      scoredCount: 2,
      totalPointsAwarded: 13,
    });
    expect(sentCount).toBe(1);

    expect(await mqDemo.next()).toEqual({
      type: 'prediction_over_scored',
      matchId: 'demo',
      inningsNumber: 1,
      overNumber: 1,
      actualRuns: 8,
      actualBucket: '6-10',
      scoredCount: 2,
      totalPointsAwarded: 13,
      leaderboardUpdated: true,
    });

    // Verify 'other' room remained isolated
    clientOther.send(JSON.stringify({ type: 'ping', clientTime: 1 }));
    expect((await mqOther.next()).type).toBe('pong');

    clientDemo.close();
    clientOther.close();
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});
