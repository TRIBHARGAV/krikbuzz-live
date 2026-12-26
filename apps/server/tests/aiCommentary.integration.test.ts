import type { MatchScorecardResponse } from '@krikbuzz/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { generateAndPersistBallCommentary } from '../src/ai/commentary.service';
import { app } from '../src/app';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { persistValidatedDelivery } from '../src/services/deliveryPersistence.service';

const hasDatabaseUrl = isDatabaseConfigured();

describe.skipIf(!hasDatabaseUrl)(
  'Module 08 - AI Ball Commentary Supabase Integration Tests',
  () => {
    const testMatchId = `test-ai-comm-${Date.now()}`;
    let testInningsId = '';

    beforeAll(async () => {
      await runMigrations();
      const pool = getDbPool();

      await pool.query(
        `INSERT INTO matches (id, title, status, current_innings)
         VALUES ($1, 'Module 08 AI Commentary Match', 'live', 1)`,
        [testMatchId],
      );
      const innRes = await pool.query<{ id: string }>(
        `INSERT INTO innings (match_id, innings_number, batting_team, bowling_team)
         VALUES ($1, 1, 'Metro Strikers', 'Coastal Titans')
         RETURNING id`,
        [testMatchId],
      );
      testInningsId = innRes.rows[0]!.id;
    }, 25_000);

    afterAll(async () => {
      const pool = getDbPool();
      await pool.query('DELETE FROM matches WHERE id = $1', [testMatchId]);
      await closeDbPool();
    }, 20_000);

    it('persists one AI commentary per (match_id, ball_seq), prevents duplicates, and surfaces it on scorecard API', async () => {
      const delivery = await persistValidatedDelivery({
        matchId: testMatchId,
        inningsId: testInningsId,
        striker: 'Aarav Mehta',
        nonStriker: 'Rohan Iyer',
        bowler: 'Vikram Nair',
        runsOffBat: 6,
        extras: 0,
        extraType: null,
        wicket: false,
        wicketType: null,
        dismissedPlayer: null,
        idempotencyKey: `${testMatchId}-ball-1`,
      });

      const fetchMock = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        commentary:
                          'Aarav Mehta launches Vikram Nair high over long-on for six!',
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch;

      const first = await generateAndPersistBallCommentary(delivery, {
        apiKey: 'test-key',
        fetchImpl: fetchMock,
      });
      const second = await generateAndPersistBallCommentary(delivery, {
        apiKey: 'test-key',
        fetchImpl: fetchMock,
      });

      expect(first?.commentary).toContain('Aarav Mehta');
      expect(second?.id).toBe(first?.id);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const scorecardRes = await request(app).get(
        `/api/matches/${testMatchId}/scorecard`,
      );
      expect(scorecardRes.status).toBe(200);
      const scorecard = scorecardRes.body as MatchScorecardResponse;
      expect(scorecard.recentBalls[0]?.aiCommentary).toBe(first?.commentary);
    }, 25_000);
  },
);
