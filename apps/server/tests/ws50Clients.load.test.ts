import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { WsServerMessage } from '@krikbuzz/shared';
import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { PersistDeliveryResult } from '../src/services/deliveryPersistence.service';
import { buildBallDeliveryMessage } from '../src/services/deliveryReplay.service';
import { createWebSocketHub } from '../src/websocket/wsHub';

function makeDelivery(seq: number): PersistDeliveryResult {
  return {
    duplicate: false,
    ball: {
      id: `load-ball-${seq}`,
      matchId: 'demo',
      inningsId: 'inn-1',
      seq,
      overNumber: Math.floor((seq - 1) / 6) + 1,
      ballNumber: ((seq - 1) % 6) + 1,
      striker: 'Aarav Mehta',
      nonStriker: 'Rohan Kulkarni',
      bowler: 'Kunal Chatterjee',
      runsOffBat: 1,
      extras: 0,
      extraType: null,
      totalRuns: 1,
      isLegalDelivery: true,
      wicket: false,
      wicketType: null,
      dismissedPlayer: null,
      commentary: `Ball ${seq}`,
      createdAt: new Date().toISOString(),
    },
    innings: {
      id: 'inn-1',
      matchId: 'demo',
      inningsNumber: 1,
      battingTeam: 'Metro Strikers',
      bowlingTeam: 'Coastal Titans',
      totalRuns: seq,
      wickets: 0,
      legalBalls: seq,
      overs: `${Math.floor(seq / 6)}.${seq % 6}`,
      currentRunRate: 6,
      inningsCompleted: false,
      createdAt: new Date().toISOString(),
    },
  };
}

describe('50-Client Concurrent WebSocket Load & Reconnect Test', () => {
  it('delivers 100% of broadcasts under 1s with zero gaps/duplicates and recovers on reconnect', async () => {
    const CLIENT_COUNT = 50;
    const BALL_COUNT = 10;
    const history: PersistDeliveryResult[] = [];

    const server = http.createServer((_req, res) => {
      res.statusCode = 200;
      res.end('ok');
    });
    const hub = createWebSocketHub({
      heartbeatIntervalMs: 0,
      replayFetcher: async (_matchId, lastSeq) =>
        history
          .filter((d) => d.ball.seq > lastSeq)
          .map((d) => buildBallDeliveryMessage(d.ball, d.innings)),
    }).attach(server);

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    const receivedSeqs: number[][] = Array.from(
      { length: CLIENT_COUNT },
      () => [],
    );
    const latenciesMs: number[] = [];

    try {
      // Connect 50 concurrent WebSocket clients via /ws?matchId=demo&since=0
      const sockets = await Promise.all(
        Array.from({ length: CLIENT_COUNT }, (_, idx) => {
          return new Promise<WebSocket>((resolve, reject) => {
            const ws = new WebSocket(
              `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`,
            );
            ws.on('message', (raw) => {
              const msg = JSON.parse(String(raw)) as WsServerMessage & {
                sentAtMs?: number;
              };
              if (msg.type === 'replay_complete') {
                resolve(ws);
              } else if (msg.type === 'ball' || msg.type === 'ball_delivery') {
                receivedSeqs[idx]?.push(msg.seq);
              }
            });
            ws.on('error', reject);
          });
        }),
      );

      expect(hub.getRoomClientCount('demo')).toBe(CLIENT_COUNT);

      // Broadcast 10 sequential deliveries and measure per-client delivery latency
      for (let seq = 1; seq <= BALL_COUNT; seq += 1) {
        const delivery = makeDelivery(seq);
        history.push(delivery);
        const startMs = performance.now();
        hub.broadcastBallDelivery(delivery);

        await new Promise<void>((resolve) => {
          const check = () => {
            if (receivedSeqs.every((seqs) => seqs.includes(seq))) {
              latenciesMs.push(performance.now() - startMs);
              resolve();
            } else {
              setTimeout(check, 5);
            }
          };
          check();
        });
      }

      // Verify 100% delivery, zero gaps, zero duplicates across all 50 clients
      for (let idx = 0; idx < CLIENT_COUNT; idx += 1) {
        expect(receivedSeqs[idx]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      }

      const maxLatencyMs = Math.max(...latenciesMs);
      expect(maxLatencyMs).toBeLessThan(1000);

      // Force-disconnect client 0 and verify reconnect replay from since=6 recovers 7..10
      sockets[0]?.close();
      const replayedSeqs: number[] = [];
      await new Promise<void>((resolve, reject) => {
        const wsReconnect = new WebSocket(
          `ws://127.0.0.1:${port}/ws?matchId=demo&since=6`,
        );
        wsReconnect.on('message', (raw) => {
          const msg = JSON.parse(String(raw)) as WsServerMessage;
          if (msg.type === 'ball' || msg.type === 'ball_delivery') {
            replayedSeqs.push(msg.seq);
          } else if (msg.type === 'replay_complete') {
            wsReconnect.close();
            resolve();
          }
        });
        wsReconnect.on('error', reject);
      });
      expect(replayedSeqs).toEqual([7, 8, 9, 10]);

      for (const ws of sockets) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      }
    } finally {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 20_000);
});
