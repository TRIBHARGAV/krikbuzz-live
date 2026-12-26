import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { signAccessToken } from '../src/utils/jwt';
import {
  parseChatCursor,
  validateCreateChatMessageBody,
  validateListChatMessagesQuery,
} from '../src/validators/chat.validator';

describe('Module 07 Stage 7.1 - Chat Backend Unit Tests', () => {
  it('validates chat message text length and rejects empty or oversized messages', () => {
    expect(validateCreateChatMessageBody({ text: '  What a shot!  ' })).toEqual({
      text: 'What a shot!',
    });

    expect(() => validateCreateChatMessageBody({ text: '   ' })).toThrow(
      /empty/i,
    );
    expect(() =>
      validateCreateChatMessageBody({ text: 'a'.repeat(501) }),
    ).toThrow(/500/);
  });

  it('validates cursor format and pagination limits', () => {
    const validCursor =
      '2026-12-26T02:00:00.000Z|11111111-1111-4111-8111-111111111111';
    expect(parseChatCursor(validCursor)).toEqual({
      createdAt: '2026-12-26T02:00:00.000Z',
      id: '11111111-1111-4111-8111-111111111111',
    });

    expect(() => parseChatCursor('bad-cursor')).toThrow();
    expect(() =>
      validateListChatMessagesQuery({ limit: '200' }),
    ).toThrow(/100/);
  });

  it('rejects unauthenticated POST /api/chat/:matchId/messages with 401', async () => {
    const res = await request(app)
      .post('/api/chat/demo/messages')
      .send({ text: 'Hello!' });
    expect(res.status).toBe(401);
  });

  it('rejects empty or oversized message bodies at HTTP layer with 400', async () => {
    const token = signAccessToken({
      userId: '00000000-0000-0000-0000-000000000001',
      role: 'fan',
    });

    const emptyRes = await request(app)
      .post('/api/chat/demo/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: '   ' });
    expect(emptyRes.status).toBe(400);

    const longRes = await request(app)
      .post('/api/chat/demo/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'x'.repeat(501) });
    expect(longRes.status).toBe(400);
  });

  it('rejects malformed cursor query parameter with 400', async () => {
    const res = await request(app).get(
      '/api/chat/demo/messages?before=not-a-valid-cursor',
    );
    expect(res.status).toBe(400);
  });
});
