import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { WsServerMessage } from '@krikbuzz/shared';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { app } from '../src/app';
import * as chatService from '../src/services/chat.service';
import * as predictionService from '../src/services/prediction.service';
import { demoBallSimulator } from '../src/simulator/ballSimulator';
import { signAccessToken } from '../src/utils/jwt';
import { createWebSocketHub } from '../src/websocket/wsHub';

describe('Round 2 API & WebSocket Contract Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('auto-subscribes and replays on WebSocket /ws?matchId=<id>&since=<seq>', async () => {
    const server = http.createServer(app);
    const hub = createWebSocketHub({
      replayFetcher: async (matchId, lastSeq) => [
        {
          type: 'ball_delivery',
          matchId,
          seq: lastSeq + 1,
          ball: {
            id: 'b-11',
            matchId,
            inningsId: 'inn-1',
            seq: lastSeq + 1,
            overNumber: 2,
            ballNumber: 5,
            striker: 'Aarav Mehta',
            nonStriker: 'Rohan Kulkarni',
            bowler: 'Kunal Chatterjee',
            runsOffBat: 4,
            extras: 0,
            extraType: null,
            totalRuns: 4,
            isLegalDelivery: true,
            wicket: false,
            wicketType: null,
            dismissedPlayer: null,
            commentary: 'Four!',
            createdAt: new Date().toISOString(),
          },
          innings: {
            totalRuns: 24,
            wickets: 1,
            legalBalls: 11,
            overs: '1.5',
            currentRunRate: 13.09,
            inningsCompleted: false,
          },
        },
      ],
    }).attach(server);

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      const messages = await new Promise<WsServerMessage[]>((resolve, reject) => {
        const received: WsServerMessage[] = [];
        const ws = new WebSocket(
          `ws://127.0.0.1:${port}/ws?matchId=demo&since=10`,
        );

        ws.on('message', (raw) => {
          const parsed = JSON.parse(String(raw)) as WsServerMessage;
          received.push(parsed);
          if (parsed.type === 'replay_complete') {
            ws.close();
            resolve(received);
          }
        });
        ws.on('error', reject);
      });

      expect(messages.map((m) => m.type)).toEqual([
        'connected',
        'subscribed',
        'ball_delivery',
        'replay_complete',
      ]);
      const replayDone = messages[3];
      if (replayDone?.type === 'replay_complete') {
        expect(replayDone.fromSeq).toBe(10);
        expect(replayDone.toSeq).toBe(11);
        expect(replayDone.replayedCount).toBe(1);
      }
    } finally {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('protects POST /api/matches/:id/simulate as admin-only', async () => {
    const unauthRes = await request(app).post('/api/matches/demo/simulate');
    expect(unauthRes.status).toBe(401);

    const fanToken = signAccessToken({
      userId: 'fan-1',
      role: 'fan',
    });
    const fanRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(fanRes.status).toBe(403);

    const adminToken = signAccessToken({
      userId: 'admin-1',
      role: 'admin',
    });
    vi.spyOn(demoBallSimulator, 'stepOnce').mockResolvedValueOnce({
      duplicate: false,
      ball: {
        id: 'b-1',
        matchId: 'demo',
        inningsId: 'inn-1',
        seq: 1,
        overNumber: 1,
        ballNumber: 1,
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
        commentary: 'Single.',
        createdAt: new Date().toISOString(),
      },
      innings: {
        id: 'inn-1',
        matchId: 'demo',
        inningsNumber: 1,
        battingTeam: 'Metro Strikers',
        bowlingTeam: 'Coastal Titans',
        totalRuns: 1,
        wickets: 0,
        legalBalls: 1,
        overs: '0.1',
        currentRunRate: 6,
        inningsCompleted: false,
        createdAt: new Date().toISOString(),
      },
    });

    const adminRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(201);
    expect(adminRes.body.ball.seq).toBe(1);
  });

  it('supports /api/matches/:id/predictions, /leaderboard, and /chat aliases', async () => {
    const fanToken = signAccessToken({
      userId: 'fan-1',
      role: 'fan',
    });

    const submitSpy = vi
      .spyOn(predictionService, 'submitPrediction')
      .mockResolvedValueOnce({
        id: 'pred-1',
        matchId: 'demo',
        userId: 'fan-1',
        inningsNumber: 1,
        overNumber: 2,
        predictedBucket: '6-10',
        points: 0,
        status: 'pending',
        createdAt: new Date().toISOString(),
      });

    const predRes = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ inningsNumber: 1, overNumber: 2, bucket: '6-10' });
    expect(predRes.status).toBe(201);
    expect(submitSpy).toHaveBeenCalledWith(
      expect.objectContaining({ matchId: 'demo', overNumber: 2 }),
    );

    vi.spyOn(predictionService, 'getMatchLeaderboard').mockResolvedValueOnce({
      matchId: 'demo',
      leaderboard: [],
      pagination: { limit: 50, offset: 0, totalEntries: 0, hasMore: false },
    });
    const lbRes = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.matchId).toBe('demo');

    vi.spyOn(chatService, 'postMatchChatMessage').mockResolvedValueOnce({
      id: 'msg-1',
      matchId: 'demo',
      userId: 'fan-1',
      userName: 'Fan',
      userRole: 'fan',
      message: 'Go Strikers!',
      moderationStatus: 'approved',
      createdAt: new Date().toISOString(),
    });
    const chatRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Go Strikers!' });
    expect(chatRes.status).toBe(201);
  });
});
