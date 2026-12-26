import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ChatMessageRecord, WsServerMessage } from '@krikbuzz/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import * as moderationService from '../src/ai/moderation.service';
import * as chatRepo from '../src/repositories/chat.repository';
import * as matchesRepo from '../src/repositories/matches.repository';
import * as usersRepo from '../src/repositories/users.repository';
import {
  postMatchChatMessage,
  setOnChatMessageListener,
} from '../src/services/chat.service';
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
  };
}

describe('Module 07 Stage 7.3 - WebSocket Chat Unit Tests', () => {
  afterEach(() => {
    setOnChatMessageListener(null);
    vi.restoreAllMocks();
  });

  it('broadcasts approved chat_message to multiple Match A subscribers, isolates Match B, and strips moderation metadata', async () => {
    const server = http.createServer((_req, res) => {
      res.statusCode = 200;
      res.end('ok');
    });
    const hub = createWebSocketHub({ heartbeatIntervalMs: 0 }).attach(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const wsUrl = `ws://127.0.0.1:${port}/ws`;

    const cA1 = new WebSocket(wsUrl);
    const cA2 = new WebSocket(wsUrl);
    const cB = new WebSocket(wsUrl);
    const mqA1 = createMessageQueue(cA1);
    const mqA2 = createMessageQueue(cA2);
    const mqB = createMessageQueue(cB);

    await Promise.all([
      new Promise<void>((r) => cA1.once('open', () => r())),
      new Promise<void>((r) => cA2.once('open', () => r())),
      new Promise<void>((r) => cB.once('open', () => r())),
    ]);
    await Promise.all([mqA1.next(), mqA2.next(), mqB.next()]);

    cA1.send(JSON.stringify({ type: 'subscribe', matchId: 'match-a' }));
    cA2.send(JSON.stringify({ type: 'subscribe', matchId: 'match-a' }));
    cB.send(JSON.stringify({ type: 'subscribe', matchId: 'match-b' }));
    await Promise.all([mqA1.next(), mqA2.next(), mqB.next()]);

    // Non-approved messages must NEVER broadcast
    for (const status of ['pending', 'blocked', 'flagged'] as const) {
      expect(
        hub.broadcastChatMessage({
          id: 'm0',
          matchId: 'match-a',
          userId: 'u1',
          userName: 'Fan',
          userRole: 'fan',
          text: 'Hidden',
          moderationStatus: status,
          createdAt: '2026-12-26T02:00:00.000Z',
        }),
      ).toBe(0);
    }

    // Approved message broadcasts to both Match A subscribers only
    const sent = hub.broadcastChatMessage({
      id: 'm1',
      matchId: 'match-a',
      userId: 'u1',
      userName: 'Aarav',
      userRole: 'fan',
      text: 'What a yorker!',
      moderationStatus: 'approved',
      createdAt: '2026-12-26T02:00:01.000Z',
    });
    expect(sent).toBe(2);

    const msgA1 = await mqA1.next();
    const msgA2 = await mqA2.next();
    expect(msgA1).toEqual({
      type: 'chat_message',
      matchId: 'match-a',
      message: {
        id: 'm1',
        matchId: 'match-a',
        userId: 'u1',
        userName: 'Aarav',
        userRole: 'fan',
        text: 'What a yorker!',
        createdAt: '2026-12-26T02:00:01.000Z',
      },
    });
    expect(msgA2).toEqual(msgA1);
    if (msgA1.type === 'chat_message') {
      expect(msgA1.message).not.toHaveProperty('moderationStatus');
      expect(msgA1.message).not.toHaveProperty('moderationReason');
    }

    // Match B remained isolated; malformed WS payload handled safely
    cB.send('{bad-json');
    expect((await mqB.next()).type).toBe('error');

    cA1.close();
    cA2.close();
    cB.close();
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('does not undo persistence when WS listener throws and does not broadcast on DB failure', async () => {
    vi.spyOn(matchesRepo, 'findMatchById').mockResolvedValue({
      id: 'demo',
      title: 'Demo',
      status: 'live',
      currentInnings: 1,
      createdAt: '2026-12-26T00:00:00.000Z',
      updatedAt: '2026-12-26T00:00:00.000Z',
    });
    vi.spyOn(usersRepo, 'findUserById').mockResolvedValue({
      id: 'u1',
      email: 'fan@example.com',
      name: 'Fan',
      role: 'fan',
      passwordHash: 'hash',
      createdAt: '2026-12-26T00:00:00.000Z',
      updatedAt: '2026-12-26T00:00:00.000Z',
    });
    vi.spyOn(moderationService, 'moderateChatMessage').mockResolvedValue({
      isAllowed: true,
      category: null,
      reason: 'Safe',
      confidence: 0.99,
    });

    const savedRecord: ChatMessageRecord = {
      id: 'msg-1',
      matchId: 'demo',
      userId: 'u1',
      userName: 'Fan',
      userRole: 'fan',
      text: 'Go strikers!',
      moderationStatus: 'approved',
      createdAt: '2026-12-26T02:00:00.000Z',
    };
    const saveSpy = vi
      .spyOn(chatRepo, 'saveChatMessageWithUser')
      .mockResolvedValueOnce(savedRecord);

    // 1. Listener failure must NOT fail postMatchChatMessage
    setOnChatMessageListener(() => {
      throw new Error('WS hub failure');
    });
    const result = await postMatchChatMessage({
      matchId: 'demo',
      userId: 'u1',
      text: 'Go strikers!',
    });
    expect(result).toEqual(savedRecord);

    // 2. DB persistence failure must NOT invoke WS listener
    const listenerSpy = vi.fn();
    setOnChatMessageListener(listenerSpy);
    saveSpy.mockRejectedValueOnce(new Error('DB write failed'));

    await expect(
      postMatchChatMessage({
        matchId: 'demo',
        userId: 'u1',
        text: 'Will fail DB',
      }),
    ).rejects.toThrow('DB write failed');
    expect(listenerSpy).not.toHaveBeenCalled();
  });
});
