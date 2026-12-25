import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { errorHandler } from '../src/middleware/errorHandler';

describe('Krikbuzz Live API - Module 01', () => {
  it('GET /api/health returns HTTP 200 and JSON', async () => {
    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/i);
  });

  it('GET /api/health returns exactly {"status":"ok"}', async () => {
    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
    expect(Object.keys(response.body as Record<string, unknown>)).toEqual([
      'status',
    ]);
  });

  it('returns HTTP 404 with consistent JSON for unknown API routes', async () => {
    const response = await request(app).get('/api/non-existent-route');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/i);
    expect(response.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Cannot GET /api/non-existent-route',
      },
    });
  });

  it('handles invalid JSON request bodies safely with HTTP 400', async () => {
    const response = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{"invalidJson": ');

    expect(response.status).toBe(400);
    expect(response.headers['content-type']).toMatch(/application\/json/i);
    expect(response.body).toEqual({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON in request body',
      },
    });
  });

  it('does not leak stack traces or sensitive environment details on errors', async () => {
    const testApp = express();
    testApp.get('/boom', () => {
      throw new Error('Database connection string postgres://secret-user:secret-pass@localhost/db');
    });
    testApp.use(errorHandler);

    const response = await request(testApp).get('/boom');

    expect(response.status).toBe(500);
    expect(response.headers['content-type']).toMatch(/application\/json/i);
    expect(response.body).toEqual({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected internal error occurred',
      },
    });

    const rawBody = JSON.stringify(response.body);
    expect(rawBody).not.toContain('stack');
    expect(rawBody).not.toContain('secret-pass');
    expect(rawBody).not.toContain('postgres://');
  });
});
