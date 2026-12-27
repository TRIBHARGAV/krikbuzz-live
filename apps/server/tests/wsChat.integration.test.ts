import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  ChatMessagesPageResponse,
  CreateChatMessageResponse,
  WsServerMessage,
} from '@krikbuzz/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import * as moderationService from '../src/ai/moderation.service';
import { app } from '../src/app';
import { env } from '../src/config/env';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { setOnChatMessageListener } from '../src/services/chat.service';
import { AppError } from '../src/utils/AppError';
import { signAccessToken } from '../src/utils/jwt';
import { createWebSocketHub, type WebSocketHub } from '../src/websocket/wsHub';

function checkIsolatedTestDatabase(): { ready: boolean; reason?: string } {
  const candidateUrl =
    process.env.TEST_DATABASE_URL?.trim() || env.DATABASE_URL;
  if (!isDatabaseConfigured() || !candidateUrl) {
    return {
      ready: false,
      reason: 'Skipped prerequisite: DATABASE_URL / TEST_DATABASE_URL is not configured.',
    };
  }

  try {
    const parsed = new URL(candidateUrl);
    const host = parsed.hostname.toLowerCase();
    const isLocalHost =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]';
    if (isLocalHost) {
      return { ready: true };
    }
    return {
      ready: false,
      reason:
        'Skipped prerequisite: refusing to run destructive WebSocket chat integration tests against non-local database host. Configure TEST_DATABASE_URL or DATABASE_URL with localhost, 127.0.0.1, or ::1.',
    };
  } catch {
    return {
      ready: false,
      reason: 'Skipped prerequisite: configured database URL is invalid.',
    };
  }
}

const dbPrerequisite = checkIsolatedTestDatabase();
if (!dbPrerequisite.ready && dbPrerequisite.reason) {
  console.info(`[wsChat.integration.test] ${dbPrerequisite.reason}`);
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

describe.skipIf(!dbPrerequisite.ready)(
  'Module 07 Stage 7.3 - WebSocket Chat Supabase Integration Tests',
  () => {
    const matchA = `test-wschat-a-${Date.now()}`;
    const matchB = `test-wschat-b-${Date.now()}`;
    const createdUserIds: string[] = [];
    let dbInitialized = false;
    let matchesInserted = false;
    let fanToken = '';
    let server: http.Server | undefined;
    let hub: WebSocketHub | undefined;
    let wsUrl = '';

    beforeAll(async () => {
      try {
        await runMigrations();
        dbInitialized = true;
      } catch (err) {
        const pgCode =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : 'UNKNOWN';
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Database setup failed before WS chat integration tests (code=${pgCode}): ${message}`,
        );
      }

      const pool = getDbPool();

      await pool.query(
        `INSERT INTO matches (id, title, status, current_innings)
         VALUES ($1, 'WS Chat Match A', 'live', 1),
                ($2, 'WS Chat Match B', 'live', 1)`,
        [matchA, matchB],
      );
      matchesInserted = true;

      const email = `ws-chat-fan-${Date.now()}@example.com`;
      const userRes = await pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, '$2a$10$dummyhashfortestingonly000000000000000000000000000', 'WS Chat Fan', 'fan')
         RETURNING id`,
        [email],
      );
      const userId = userRes.rows[0]!.id;
      createdUserIds.push(userId);
      fanToken = signAccessToken({ userId, role: 'fan' });

      server = http.createServer(app);
      hub = createWebSocketHub({ heartbeatIntervalMs: 0 }).attach(server);
      setOnChatMessageListener((msg) => {
        hub?.broadcastChatMessage(msg);
      });

      await new Promise<void>((resolve) =>
        server!.listen(0, '127.0.0.1', resolve),
      );
      const { port } = server.address() as AddressInfo;
      wsUrl = `ws://127.0.0.1:${port}/ws`;
    }, 25_000);

    afterEach(() => {
      vi.restoreAllMocks();
    });

    afterAll(async () => {
      setOnChatMessageListener(null);
      try {
        if (hub) {
          await hub.close();
        }
        if (server?.listening) {
          await new Promise<void>((resolve) =>
            server!.close(() => resolve()),
          );
        }
        if (dbInitialized) {
          const pool = getDbPool();
          if (matchesInserted) {
            await pool.query('DELETE FROM matches WHERE id IN ($1, $2)', [
              matchA,
              matchB,
            ]);
          }
          if (createdUserIds.length > 0) {
            await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
              createdUserIds,
            ]);
          }
        }
      } finally {
        await closeDbPool();
      }
    }, 20_000);

    it('broadcasts approved chat messages after persistence, skips rejected/failed ones, isolates rooms, and supports reconnect history recovery', async () => {
      const modSpy = vi
        .spyOn(moderationService, 'moderateChatMessage')
        .mockResolvedValue({
          isAllowed: true,
          category: null,
          reason: 'Safe cricket message',
          confidence: 0.99,
        });

      const wsA = new WebSocket(wsUrl);
      const wsB = new WebSocket(wsUrl);
      const mqA = createMessageQueue(wsA);
      const mqB = createMessageQueue(wsB);

      await Promise.all([
        new Promise<void>((r) => wsA.once('open', () => r())),
        new Promise<void>((r) => wsB.once('open', () => r())),
      ]);
      await Promise.all([mqA.next(), mqB.next()]);

      wsA.send(JSON.stringify({ type: 'subscribe', matchId: matchA }));
      wsB.send(JSON.stringify({ type: 'subscribe', matchId: matchB }));
      await Promise.all([mqA.next(), mqB.next()]);

      // 1. Approved POST -> persisted -> broadcast to wsA only
      const post1 = await request(server)
        .post(`/api/chat/${matchA}/messages`)
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: 'Brilliant powerplay!' });
      expect(post1.status).toBe(201);
      const saved1 = (post1.body as CreateChatMessageResponse).message;

      const wsEvent1 = await mqA.next();
      expect(wsEvent1).toEqual({
        type: 'chat_message',
        matchId: matchA,
        message: {
          id: saved1.id,
          matchId: matchA,
          userId: saved1.userId,
          userName: 'WS Chat Fan',
          userRole: 'fan',
          text: 'Brilliant powerplay!',
          createdAt: saved1.createdAt,
        },
      });

      // 2. Rejected (422) and timeout (503) must NOT broadcast
      modSpy.mockResolvedValueOnce({
        isAllowed: false,
        category: 'harassment',
        reason: 'Harassment',
        confidence: 0.95,
      });
      const rejectedRes = await request(server)
        .post(`/api/chat/${matchA}/messages`)
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: 'Disallowed attack' });
      expect(rejectedRes.status).toBe(422);

      modSpy.mockRejectedValueOnce(
        new AppError(503, 'MODERATION_UNAVAILABLE', 'Timeout'),
      );
      const outageRes = await request(server)
        .post(`/api/chat/${matchA}/messages`)
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: 'During timeout' });
      expect(outageRes.status).toBe(503);

      // Verify wsA and wsB received no rejected/outage/cross-match events
      wsA.send(JSON.stringify({ type: 'ping', clientTime: 1 }));
      wsB.send(JSON.stringify({ type: 'ping', clientTime: 2 }));
      expect((await mqA.next()).type).toBe('pong');
      expect((await mqB.next()).type).toBe('pong');

      // 3. Disconnect wsA, post a missed message, then reconnect and reconcile via REST
      wsA.close();
      await new Promise<void>((resolve) => {
        if (wsA.readyState === WebSocket.CLOSED) resolve();
        else wsA.once('close', () => resolve());
      });

      const post2 = await request(server)
        .post(`/api/chat/${matchA}/messages`)
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: 'Missed while offline!' });
      expect(post2.status).toBe(201);

      const wsAReconnected = new WebSocket(wsUrl);
      const mqAReconnected = createMessageQueue(wsAReconnected);
      await new Promise<void>((r) => wsAReconnected.once('open', () => r()));
      expect((await mqAReconnected.next()).type).toBe('connected');
      wsAReconnected.send(JSON.stringify({ type: 'subscribe', matchId: matchA }));
      expect((await mqAReconnected.next()).type).toBe('subscribed');

      const historyRes = await request(server).get(
        `/api/chat/${matchA}/messages?limit=10`,
      );
      expect(historyRes.status).toBe(200);
      expect(
        (historyRes.body as ChatMessagesPageResponse).messages.map(
          (m) => m.text,
        ),
      ).toEqual(['Missed while offline!', 'Brilliant powerplay!']);

      wsAReconnected.close();
      wsB.close();
    }, 30_000);
  },
);
