import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { parseEnv } from '../src/config/env';

describe('Module 10 - Production Deployment Readiness', () => {
  it('enables trust proxy on Express for accurate client IP rate limiting behind TLS proxies', () => {
    const app = createApp();
    expect(app.get('trust proxy')).toBe(1);
  });

  it('enforces >= 32-character JWT_SECRET when NODE_ENV=production', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        CLIENT_URL: 'https://krikbuzz-live.vercel.app',
      }),
    ).toThrow(/JWT_SECRET is required in production/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        CLIENT_URL: 'https://krikbuzz-live.vercel.app',
        JWT_SECRET: 'too-short-for-production',
      }),
    ).toThrow(/at least 32 characters/);

    const valid = parseEnv({
      NODE_ENV: 'production',
      CLIENT_URL: 'https://krikbuzz-live.vercel.app,https://krikbuzz.example.com',
      JWT_SECRET: 'a-very-strong-production-secret-at-least-32-chars',
      SIMULATOR_AUTO_START: 'true',
    });

    expect(valid.NODE_ENV).toBe('production');
    expect(valid.SIMULATOR_AUTO_START).toBe('true');
  });

  it('rejects disallowed CORS origins with HTTP 403', async () => {
    const app = createApp();
    const res = await request(app)
      .get('/api/health')
      .set('Origin', 'https://untrusted.example.com');

    expect(res.status).toBe(403);
    expect(res.body?.error?.code).toBe('CORS_ORIGIN_DENIED');
  });
});
