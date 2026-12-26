import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/errorHandler';
import { createRateLimiter } from '../src/middleware/rateLimit';

describe('Stage B - API Rate Limiting Middleware Tests', () => {
  it('allows requests within the window and returns HTTP 429 with Retry-After when exceeded', async () => {
    const testApp = express();
    testApp.post(
      '/limited',
      createRateLimiter({
        windowMs: 60_000,
        maxRequests: 3,
        message: 'Rate limit hit',
      }),
      (_req, res) => {
        res.status(200).json({ ok: true });
      },
    );
    testApp.use(errorHandler);

    for (let i = 0; i < 3; i += 1) {
      const okRes = await request(testApp).post('/limited').send({});
      expect(okRes.status).toBe(200);
      expect(okRes.headers['x-ratelimit-limit']).toBe('3');
      expect(okRes.headers['x-ratelimit-remaining']).toBe(String(2 - i));
    }

    const blockedRes = await request(testApp).post('/limited').send({});
    expect(blockedRes.status).toBe(429);
    expect(blockedRes.headers['x-ratelimit-remaining']).toBe('0');
    expect(Number(blockedRes.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(blockedRes.body).toEqual({
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Rate limit hit',
      },
    });
  });

  it('isolates rate-limit buckets per custom key (e.g. per user ID)', async () => {
    const testApp = express();
    testApp.post(
      '/user-limited',
      createRateLimiter({
        windowMs: 60_000,
        maxRequests: 1,
        keyGenerator: (req) => String(req.headers['x-user-id'] ?? 'anon'),
      }),
      (_req, res) => {
        res.status(201).json({ ok: true });
      },
    );
    testApp.use(errorHandler);

    const user1First = await request(testApp)
      .post('/user-limited')
      .set('x-user-id', 'u1')
      .send({});
    expect(user1First.status).toBe(201);

    const user1Second = await request(testApp)
      .post('/user-limited')
      .set('x-user-id', 'u1')
      .send({});
    expect(user1Second.status).toBe(429);

    const user2First = await request(testApp)
      .post('/user-limited')
      .set('x-user-id', 'u2')
      .send({});
    expect(user2First.status).toBe(201);
  });
});
