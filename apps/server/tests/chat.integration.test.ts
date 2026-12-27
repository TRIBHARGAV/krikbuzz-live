import type {
  ChatMessagesPageResponse,
  ChatStatsResponse,
  CreateChatMessageResponse,
} from '@krikbuzz/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as moderationService from '../src/ai/moderation.service';
import { app } from '../src/app';
import { env } from '../src/config/env';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { saveChatMessage } from '../src/repositories/chat.repository';
import { AppError } from '../src/utils/AppError';
import { signAccessToken } from '../src/utils/jwt';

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
        'Skipped prerequisite: refusing to run destructive chat integration tests against non-local database host. Configure TEST_DATABASE_URL or DATABASE_URL with localhost, 127.0.0.1, or ::1.',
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
  console.info(`[chat.integration.test] ${dbPrerequisite.reason}`);
}

describe.skipIf(!dbPrerequisite.ready)(
  'Module 07 Stages 7.1–7.2 - Chat & Moderation Supabase Integration Tests',
  () => {
    const testMatchId = `test-chat-7-1-${Date.now()}`;
    const createdUserIds: string[] = [];
    let dbInitialized = false;
    let matchInserted = false;
    let fan1: { userId: string; token: string };
    let fan2: { userId: string; token: string };

    async function createTestFan(name: string) {
      const pool = getDbPool();
      const email = `chat-${name.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
      const res = await pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, '$2a$10$dummyhashfortestingonly000000000000000000000000000', $2, 'fan')
         RETURNING id`,
        [email, name],
      );
      const userId = res.rows[0]!.id;
      createdUserIds.push(userId);
      return {
        userId,
        token: signAccessToken({ userId, role: 'fan' }),
      };
    }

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
          `Database setup failed before chat integration tests (code=${pgCode}): ${message}`,
        );
      }

      const pool = getDbPool();

      await pool.query(
        `INSERT INTO matches (id, title, status, current_innings)
         VALUES ($1, 'Stage 7.1-7.2 Chat Integration Match', 'live', 1)`,
        [testMatchId],
      );
      matchInserted = true;

      fan1 = await createTestFan('Chat Fan One');
      fan2 = await createTestFan('Chat Fan Two');
    }, 25_000);

    afterEach(() => {
      vi.restoreAllMocks();
    });

    afterAll(async () => {
      try {
        if (dbInitialized) {
          const pool = getDbPool();
          if (matchInserted) {
            await pool.query('DELETE FROM matches WHERE id = $1', [
              testMatchId,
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

    it('moderates messages before persistence, returns 422 on rejection, fails closed 503 on outage, and hides blocked messages from public reads', async () => {
      const modSpy = vi
        .spyOn(moderationService, 'moderateChatMessage')
        .mockResolvedValue({
          isAllowed: true,
          category: null,
          reason: 'Safe cricket discussion',
          confidence: 0.99,
        });

      // 1. Unknown match -> 404
      const missingRes = await request(app)
        .post('/api/chat/nonexistent-match-xyz/messages')
        .set('Authorization', `Bearer ${fan1.token}`)
        .send({ text: 'Hello?' });
      expect(missingRes.status).toBe(404);

      // 2. Post 3 approved messages sequentially
      const texts = ['Great start!', 'What a six!', 'Superb yorker!'];
      for (let i = 0; i < texts.length; i += 1) {
        const sender = i % 2 === 0 ? fan1 : fan2;
        const postRes = await request(app)
          .post(`/api/chat/${testMatchId}/messages`)
          .set('Authorization', `Bearer ${sender.token}`)
          .send({ text: texts[i] });
        expect(postRes.status).toBe(201);
        const body = postRes.body as CreateChatMessageResponse;
        expect(body.message).toMatchObject({
          matchId: testMatchId,
          userId: sender.userId,
          text: texts[i],
          moderationStatus: 'approved',
        });
        expect(body.message.userName).toBeDefined();
      }

      // 3. Moderation rejection -> HTTP 422, persisted as 'blocked' audit row, never public
      modSpy.mockResolvedValueOnce({
        isAllowed: false,
        category: 'abusive_language',
        reason: 'Contains abusive insult',
        confidence: 0.96,
      });

      const rejectedRes = await request(app)
        .post(`/api/chat/${testMatchId}/messages`)
        .set('Authorization', `Bearer ${fan1.token}`)
        .send({ text: 'Offensive insult here' });
      expect(rejectedRes.status).toBe(422);
      expect(rejectedRes.body).toEqual({
        error: {
          code: 'CHAT_MESSAGE_REJECTED',
          message:
            'Your message was rejected by content moderation. Please keep chat respectful and on-topic.',
        },
      });

      // 4. Moderation outage / timeout -> fail closed HTTP 503, nothing persisted
      modSpy.mockRejectedValueOnce(
        new AppError(
          503,
          'MODERATION_UNAVAILABLE',
          'Chat moderation service is temporarily unavailable. Please try again shortly.',
        ),
      );
      const outageRes = await request(app)
        .post(`/api/chat/${testMatchId}/messages`)
        .set('Authorization', `Bearer ${fan2.token}`)
        .send({ text: 'Message during moderation outage' });
      expect(outageRes.status).toBe(503);

      // Insert pending message directly to verify public filter excludes pending too
      await saveChatMessage({
        matchId: testMatchId,
        userId: fan2.userId,
        text: 'Pending message should not be public',
        moderationStatus: 'pending',
      });

      // 5. Cursor pagination: page 1 (limit=2) -> only approved messages returned
      const page1Res = await request(app).get(
        `/api/chat/${testMatchId}/messages?limit=2`,
      );
      expect(page1Res.status).toBe(200);
      const page1 = page1Res.body as ChatMessagesPageResponse;
      expect(page1.messages.map((m) => m.text)).toEqual([
        'Superb yorker!',
        'What a six!',
      ]);
      expect(page1.pagination.hasMore).toBe(true);
      expect(page1.pagination.nextCursor).toBeTruthy();

      const page2Res = await request(app).get(
        `/api/chat/${testMatchId}/messages?limit=2&before=${encodeURIComponent(page1.pagination.nextCursor!)}`,
      );
      expect(page2Res.status).toBe(200);
      const page2 = page2Res.body as ChatMessagesPageResponse;
      expect(page2.messages.map((m) => m.text)).toEqual(['Great start!']);
      expect(page2.pagination.hasMore).toBe(false);
      expect(page2.pagination.nextCursor).toBeNull();

      // 6. Stats: 3 approved, 1 blocked (422), 1 pending = 5 total, 2 unique approved participants
      const statsRes = await request(app).get(`/api/chat/${testMatchId}/stats`);
      expect(statsRes.status).toBe(200);
      expect(statsRes.body as ChatStatsResponse).toEqual({
        matchId: testMatchId,
        approvedCount: 3,
        totalCount: 5,
        uniqueParticipants: 2,
      });
    }, 30_000);
  },
);
