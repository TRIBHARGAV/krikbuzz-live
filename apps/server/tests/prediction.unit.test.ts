import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import {
  calculatePredictionPoints,
  classifyRunsBucket,
} from '../src/services/prediction.service';
import { signAccessToken } from '../src/utils/jwt';
import {
  validateOverParams,
  validateSubmitPredictionBody,
} from '../src/validators/prediction.validator';

describe('Module 06 Stage 6.1 - Prediction Unit Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies over runs into 0-5, 6-10, and 11+ buckets accurately', () => {
    expect(classifyRunsBucket(0)).toBe('0-5');
    expect(classifyRunsBucket(5)).toBe('0-5');
    expect(classifyRunsBucket(6)).toBe('6-10');
    expect(classifyRunsBucket(10)).toBe('6-10');
    expect(classifyRunsBucket(11)).toBe('11+');
    expect(classifyRunsBucket(24)).toBe('11+');
    expect(() => classifyRunsBucket(-1)).toThrow();
  });

  it('awards 10 points for exact match, 3 for adjacent, and 0 for non-adjacent buckets', () => {
    expect(calculatePredictionPoints('0-5', '0-5')).toBe(10);
    expect(calculatePredictionPoints('6-10', '6-10')).toBe(10);
    expect(calculatePredictionPoints('11+', '11+')).toBe(10);

    expect(calculatePredictionPoints('0-5', '6-10')).toBe(3);
    expect(calculatePredictionPoints('6-10', '0-5')).toBe(3);
    expect(calculatePredictionPoints('6-10', '11+')).toBe(3);
    expect(calculatePredictionPoints('11+', '6-10')).toBe(3);

    expect(calculatePredictionPoints('0-5', '11+')).toBe(0);
    expect(calculatePredictionPoints('11+', '0-5')).toBe(0);
  });

  it('validates prediction request payloads and rejects invalid buckets or innings', () => {
    expect(
      validateSubmitPredictionBody({
        matchId: ' demo ',
        inningsNumber: 1,
        overNumber: 3,
        bucket: '6-10',
      }),
    ).toEqual({
      matchId: 'demo',
      inningsNumber: 1,
      overNumber: 3,
      bucket: '6-10',
    });

    expect(() =>
      validateSubmitPredictionBody({
        matchId: 'demo',
        inningsNumber: 1,
        overNumber: 1,
        bucket: '12-20',
      }),
    ).toThrow(/bucket/i);

    expect(() =>
      validateSubmitPredictionBody({
        matchId: 'demo',
        inningsNumber: 3,
        overNumber: 1,
        bucket: '0-5',
      }),
    ).toThrow(/inningsNumber/i);

    expect(() =>
      validateOverParams({
        matchId: 'demo',
        inningsNumber: '1',
        overNumber: '0',
      }),
    ).toThrow(/overNumber/i);
  });

  it('rejects unauthenticated requests to protected prediction endpoints with 401', async () => {
    const postRes = await request(app).post('/api/predictions').send({
      matchId: 'demo',
      inningsNumber: 1,
      overNumber: 1,
      bucket: '0-5',
    });
    expect(postRes.status).toBe(401);

    const meRes = await request(app).get('/api/predictions/me?matchId=demo');
    expect(meRes.status).toBe(401);

    const scoreRes = await request(app)
      .post('/api/predictions/demo/score')
      .send({ inningsNumber: 1, overNumber: 1 });
    expect(scoreRes.status).toBe(401);
  });

  it('rejects invalid bucket at HTTP layer and rejects fan calling admin score endpoint with 403', async () => {
    const fanToken = signAccessToken({
      userId: '00000000-0000-0000-0000-000000000001',
      role: 'fan',
    });

    const badBucketRes = await request(app)
      .post('/api/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({
        matchId: 'demo',
        inningsNumber: 1,
        overNumber: 1,
        bucket: 'invalid-bucket',
      });
    expect(badBucketRes.status).toBe(400);

    const forbiddenScoreRes = await request(app)
      .post('/api/predictions/demo/score')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ inningsNumber: 1, overNumber: 1 });
    expect(forbiddenScoreRes.status).toBe(403);
  });
});
