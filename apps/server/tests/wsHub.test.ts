import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { WsServerMessage } from '@krikbuzz/shared';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  createWebSocketHub,
  type WebSocketHub,
  type WebSocketHubOptions,
} from '../src/websocket/wsHub';

interface TestHarness {
  server: http.Server;
  hub: WebSocketHub;
  baseUrl: string;
}

async function startTestServer(
  options: WebSocketHubOptions = {},
): Promise<TestHarness> {
  const server = http.createServer((_req, res) => {
    res.statusCode = 200;
    res.end('ok');
  });
  const hub = createWebSocketHub({
    heartbeatIntervalMs: 0, // disable background timer; tests invoke runHeartbeatCheck() explicitly
    ...options,
  }).attach(server);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const { port } = server.address() as AddressInfo;
  return {
    server,
    hub,
    baseUrl: `ws://127.0.0.1:${port}`,
  };
}

function nextMessage(ws: WebSocket): Promise<WsServerMessage> {
  return new Promise((resolve, reject) => {
    const onMessage = (data: WebSocket.RawData) => {
      cleanup();
      resolve(JSON.parse(data.toString()) as WsServerMessage);
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('WebSocket closed before receiving expected message'));
    };
    const cleanup = () => {
      ws.off('message', onMessage);
      ws.off('error', onError);
      ws.off('close', onClose);
    };
    ws.on('message', onMessage);
    ws.on('error', onError);
    ws.on('close', onClose);
  });
}

async function connectClient(
  url: string,
): Promise<{ ws: WebSocket; connectedMsg: WsServerMessage }> {
  const ws = new WebSocket(url);
  const firstMsgPromise = nextMessage(ws);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });
  const connectedMsg = await firstMsgPromise;
  return { ws, connectedMsg };
}

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  if (ws.readyState === WebSocket.CLOSED) {
    return Promise.resolve({ code: 1006, reason: '' });
  }
  return new Promise((resolve) => {
    ws.once('close', (code, reason) => {
      resolve({ code, reason: reason.toString() });
    });
  });
}

describe('Module 05 Stage 5.1 - WebSocket Hub & Match Rooms', () => {
  const activeHarnesses: TestHarness[] = [];

  afterEach(async () => {
    while (activeHarnesses.length > 0) {
      const harness = activeHarnesses.pop()!;
      await harness.hub.close();
      await new Promise<void>((resolve) => {
        harness.server.close(() => resolve());
      });
    }
  });

  it('1. accepts WebSocket connections on /ws and sends connected handshake', async () => {
    const harness = await startTestServer();
    activeHarnesses.push(harness);

    const { ws, connectedMsg } = await connectClient(`${harness.baseUrl}/ws`);
    expect(connectedMsg).toMatchObject({
      type: 'connected',
      clientId: expect.any(String),
      serverTime: expect.any(String),
    });
    expect(harness.hub.getTotalClientCount()).toBe(1);

    const closed = waitForClose(ws);
    ws.close();
    await closed;
  });

  it('2. rejects WebSocket upgrades on paths other than /ws', async () => {
    const harness = await startTestServer();
    activeHarnesses.push(harness);

    await expect(
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${harness.baseUrl}/not-ws`);
        ws.once('open', () => reject(new Error('Should not have opened /not-ws')));
        ws.once('unexpected-response', (_req, res) => {
          expect(res.statusCode).toBe(404);
          resolve();
        });
        ws.once('error', () => {
          // Socket close/error after 404 is expected if unexpected-response didn't fire first
          resolve();
        });
      }),
    ).resolves.toBeUndefined();
  });

  it('3 & 4. supports match subscription and unsubscription', async () => {
    const harness = await startTestServer();
    activeHarnesses.push(harness);

    const { ws } = await connectClient(`${harness.baseUrl}/ws`);

    const subPromise = nextMessage(ws);
    ws.send(JSON.stringify({ type: 'subscribe', matchId: 'demo', lastSeq: 4 }));
    const subMsg = await subPromise;

    expect(subMsg).toEqual({
      type: 'subscribed',
      matchId: 'demo',
      lastSeq: 4,
    });
    expect(harness.hub.getRoomClientCount('demo')).toBe(1);

    const unsubPromise = nextMessage(ws);
    ws.send(JSON.stringify({ type: 'unsubscribe', matchId: 'demo' }));
    const unsubMsg = await unsubPromise;

    expect(unsubMsg).toEqual({
      type: 'unsubscribed',
      matchId: 'demo',
    });
    expect(harness.hub.getRoomClientCount('demo')).toBe(0);
    expect(harness.hub.getActiveRoomIds()).toEqual([]);

    const closed = waitForClose(ws);
    ws.close();
    await closed;
  });

  it('5 & 6. handles invalid JSON and invalid message structures safely with error frames', async () => {
    const harness = await startTestServer();
    activeHarnesses.push(harness);

    const { ws } = await connectClient(`${harness.baseUrl}/ws`);

    const badJsonPromise = nextMessage(ws);
    ws.send('{not-valid-json');
    const badJsonMsg = await badJsonPromise;
    expect(badJsonMsg).toEqual({
      type: 'error',
      code: 'INVALID_JSON',
      message: 'Malformed JSON payload',
    });

    const badShapePromise = nextMessage(ws);
    ws.send(JSON.stringify({ type: 'subscribe', matchId: '', lastSeq: -1 }));
    const badShapeMsg = await badShapePromise;
    expect(badShapeMsg.type).toBe('error');
    if (badShapeMsg.type === 'error') {
      expect(badShapeMsg.code).toBe('INVALID_MESSAGE');
    }

    // Connection remains usable after invalid frames (ping -> pong)
    const pongPromise = nextMessage(ws);
    ws.send(JSON.stringify({ type: 'ping', clientTime: 12345 }));
    const pongMsg = await pongPromise;
    expect(pongMsg).toMatchObject({
      type: 'pong',
      clientTime: 12345,
      serverTime: expect.any(String),
    });

    const closed = waitForClose(ws);
    ws.close();
    await closed;
  });

  it('7. isolates broadcasts between match rooms', async () => {
    const harness = await startTestServer();
    activeHarnesses.push(harness);

    const { ws: demoClient } = await connectClient(`${harness.baseUrl}/ws`);
    const { ws: otherClient } = await connectClient(`${harness.baseUrl}/ws`);

    const demoSub = nextMessage(demoClient);
    demoClient.send(JSON.stringify({ type: 'subscribe', matchId: 'demo' }));
    await demoSub;

    const otherSub = nextMessage(otherClient);
    otherClient.send(JSON.stringify({ type: 'subscribe', matchId: 'match-2' }));
    await otherSub;

    const otherMessages: WsServerMessage[] = [];
    otherClient.on('message', (data) => {
      otherMessages.push(JSON.parse(data.toString()) as WsServerMessage);
    });

    const demoStatusPromise = nextMessage(demoClient);
    const sentCount = harness.hub.broadcastToMatch('demo', {
      type: 'match_status',
      matchId: 'demo',
      status: 'live',
      currentInnings: 1,
    });

    expect(sentCount).toBe(1);
    const received = await demoStatusPromise;
    expect(received).toEqual({
      type: 'match_status',
      matchId: 'demo',
      status: 'live',
      currentInnings: 1,
    });

    // Synchronize via ping/pong on otherClient to prove no match_status frame arrived before pong
    const otherPongPromise = nextMessage(otherClient);
    otherClient.send(JSON.stringify({ type: 'ping' }));
    const otherMsg = await otherPongPromise;
    expect(otherMsg.type).toBe('pong');
    expect(otherMessages.some((m) => m.type === 'match_status')).toBe(false);

    await Promise.all([
      waitForClose(demoClient),
      waitForClose(otherClient),
      (async () => {
        demoClient.close();
        otherClient.close();
      })(),
    ]);
  });

  it('8. removes disconnected clients from all rooms automatically', async () => {
    const harness = await startTestServer();
    activeHarnesses.push(harness);

    const { ws } = await connectClient(`${harness.baseUrl}/ws`);

    const sub1 = nextMessage(ws);
    ws.send(JSON.stringify({ type: 'subscribe', matchId: 'demo' }));
    await sub1;

    const sub2 = nextMessage(ws);
    ws.send(JSON.stringify({ type: 'subscribe', matchId: 'match-99' }));
    await sub2;

    expect(harness.hub.getRoomClientCount('demo')).toBe(1);
    expect(harness.hub.getRoomClientCount('match-99')).toBe(1);

    const closed = waitForClose(ws);
    ws.close();
    await closed;

    // Wait for the server-side socket close event to finish cleaning up rooms
    const deadline = Date.now() + 1000;
    while (harness.hub.getTotalClientCount() > 0 && Date.now() < deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    }

    expect(harness.hub.getTotalClientCount()).toBe(0);
    expect(harness.hub.getRoomClientCount('demo')).toBe(0);
    expect(harness.hub.getRoomClientCount('match-99')).toBe(0);
    expect(harness.hub.getActiveRoomIds()).toEqual([]);
  });

  it('9. verifies heartbeat ping/pong liveness and prunes unresponsive sockets', async () => {
    const harness = await startTestServer();
    activeHarnesses.push(harness);

    const { ws } = await connectClient(`${harness.baseUrl}/ws`);
    const sub = nextMessage(ws);
    ws.send(JSON.stringify({ type: 'subscribe', matchId: 'demo' }));
    await sub;

    // First heartbeat sends ping and marks client pending pong
    const pingReceived = new Promise<void>((resolve) => {
      ws.once('ping', () => resolve());
    });
    harness.hub.runHeartbeatCheck();
    await pingReceived;

    // Simulate unresponsive client by suppressing automatic pong on the next check:
    // ws client automatically replies with pong by default, so wait briefly for pong
    // to confirm healthy client stays alive on second check, then disable pong listener on server.
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    harness.hub.runHeartbeatCheck();
    expect(harness.hub.getTotalClientCount()).toBe(1);

    // Now prevent pong response by overriding client.pong and calling runHeartbeatCheck twice
    (ws as unknown as { pong: () => void }).pong = () => undefined;
    const closed = waitForClose(ws);
    harness.hub.runHeartbeatCheck(); // marks isAlive = false and pings
    harness.hub.runHeartbeatCheck(); // sees isAlive === false and terminates
    await closed;

    expect(harness.hub.getTotalClientCount()).toBe(0);
    expect(harness.hub.getRoomClientCount('demo')).toBe(0);
  });

  it('10. protects against slow consumers by terminating sockets exceeding bufferedAmount', async () => {
    const harness = await startTestServer({ maxBufferedAmountBytes: 64 });
    activeHarnesses.push(harness);

    const { ws: healthyClient } = await connectClient(`${harness.baseUrl}/ws`);
    const { ws: slowClient } = await connectClient(`${harness.baseUrl}/ws`);

    const subHealthy = nextMessage(healthyClient);
    healthyClient.send(JSON.stringify({ type: 'subscribe', matchId: 'demo' }));
    await subHealthy;

    const subSlow = nextMessage(slowClient);
    slowClient.send(JSON.stringify({ type: 'subscribe', matchId: 'demo' }));
    await subSlow;

    // Simulate backpressure on the server-side socket for slowClient
    const serverSockets = Array.from(
      (harness.hub as unknown as { clients: Map<WebSocket, unknown> }).clients.keys(),
    );
    const slowServerSocket = serverSockets[1]!;
    Object.defineProperty(slowServerSocket, 'bufferedAmount', {
      value: 128,
      configurable: true,
    });

    const slowClosed = waitForClose(slowClient);
    const healthyMsgPromise = nextMessage(healthyClient);

    const sentCount = harness.hub.broadcastToMatch('demo', {
      type: 'match_status',
      matchId: 'demo',
      status: 'live',
      currentInnings: 1,
    });

    expect(sentCount).toBe(1);
    await slowClosed;
    const healthyMsg = await healthyMsgPromise;
    expect(healthyMsg.type).toBe('match_status');
    expect(harness.hub.getRoomClientCount('demo')).toBe(1);

    const healthyClosed = waitForClose(healthyClient);
    healthyClient.close();
    await healthyClosed;
  });

  it('11. shuts down gracefully and closes open WebSocket clients with code 1001', async () => {
    const harness = await startTestServer();
    activeHarnesses.push(harness);

    const { ws } = await connectClient(`${harness.baseUrl}/ws`);
    const sub = nextMessage(ws);
    ws.send(JSON.stringify({ type: 'subscribe', matchId: 'demo' }));
    await sub;

    const closedPromise = waitForClose(ws);
    await harness.hub.close();
    const closeInfo = await closedPromise;

    expect(closeInfo.code).toBe(1001);
    expect(harness.hub.getTotalClientCount()).toBe(0);
    expect(harness.hub.getActiveRoomIds()).toEqual([]);
  });

  it('12. enforces WebSocket Origin allowlist while permitting missing Origin for non-browser clients', async () => {
    const server = http.createServer((_req, res) => {
      res.statusCode = 200;
      res.end('ok');
    });
    const hub = createWebSocketHub({
      heartbeatIntervalMs: 0,
      allowedOrigins: ['http://localhost:3000'],
    }).attach(server);

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const wsUrl = `ws://127.0.0.1:${port}/ws`;

    // Authorized Origin succeeds
    const allowedWs = new WebSocket(wsUrl, {
      headers: { Origin: 'http://localhost:3000' },
    });
    await new Promise<void>((resolve, reject) => {
      allowedWs.once('open', () => resolve());
      allowedWs.once('error', reject);
    });
    allowedWs.close();

    // Missing Origin (non-browser client) succeeds
    const noOriginWs = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      noOriginWs.once('open', () => resolve());
      noOriginWs.once('error', reject);
    });
    noOriginWs.close();

    // Unauthorized Origin is rejected with 403 before upgrade
    const rejectedStatus = await new Promise<number>((resolve, reject) => {
      const badWs = new WebSocket(wsUrl, {
        headers: { Origin: 'https://evil.example.com' },
      });
      badWs.once('unexpected-response', (_req, res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      badWs.once('open', () => {
        badWs.close();
        reject(new Error('Unauthorized origin should not open'));
      });
      badWs.once('error', () => {
        // Error follows unexpected-response; ignore if already resolved.
      });
    });
    expect(rejectedStatus).toBe(403);

    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});
