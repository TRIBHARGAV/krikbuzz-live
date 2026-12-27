import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import * as aiCommentaryRepo from '../src/repositories/aiCommentary.repository';
import { getMatchReplay } from '../src/services/matchRead.service';

describe('Match Replay Backend API Unit Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates cycleId and innings query parameters on GET /api/matches/:id/replay', async () => {
    const badCycle = await request(app).get(
      '/api/matches/demo/replay?cycleId=0',
    );
    expect(badCycle.status).toBe(400);

    const badInnings = await request(app).get(
      '/api/matches/demo/replay?innings=3',
    );
    expect(badInnings.status).toBe(400);
  });

  it('reconstructs replay payload from persisted balls across cycles and innings without mutating data', async () => {
    const now = new Date().toISOString();
    const queries: string[] = [];

    const mockDb = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes('FROM matches')) {
          return {
            rows: [{ id: 'demo', current_innings: 2, current_cycle_id: 2 }],
          };
        }
        if (sql.includes('FROM innings')) {
          return {
            rows: [
              {
                id: 'c2-i1',
                match_id: 'demo',
                cycle_id: 2,
                innings_number: 1,
                batting_team: 'Metro Strikers',
                bowling_team: 'Coastal Titans',
                total_runs: 120,
                wickets: 4,
                legal_balls: 60,
                created_at: now,
              },
              {
                id: 'c1-i1',
                match_id: 'demo',
                cycle_id: 1,
                innings_number: 1,
                batting_team: 'Metro Strikers',
                bowling_team: 'Coastal Titans',
                total_runs: 90,
                wickets: 6,
                legal_balls: 60,
                created_at: now,
              },
            ],
          };
        }
        if (sql.includes('FROM balls')) {
          return {
            rows: [
              {
                id: 'b-1',
                match_id: 'demo',
                innings_id: 'c1-i1',
                seq: 1,
                over_number: 1,
                ball_number: 1,
                striker: 'Aarav Mehta',
                non_striker: 'Rohan Kulkarni',
                bowler: 'Kunal Chatterjee',
                runs_off_bat: 4,
                extras: 0,
                extra_type: null,
                total_runs: 4,
                is_legal_delivery: true,
                wicket: false,
                wicket_type: null,
                dismissed_player: null,
                commentary: 'Four!',
                created_at: now,
              },
            ],
          };
        }
        return { rows: [] };
      }),
    };

    vi.spyOn(aiCommentaryRepo, 'findAiCommentaryByMatch').mockResolvedValueOnce(
      [
        {
          id: 'ai-1',
          matchId: 'demo',
          ballSeq: 1,
          commentary: 'Crisp cover drive for four!',
          createdAt: now,
        },
      ],
    );

    const replay = await getMatchReplay(
      'demo',
      { cycleId: 1, inningsNumber: 1 },
      mockDb,
    );

    expect(replay.cycleId).toBe(1);
    expect(replay.inningsNumber).toBe(1);
    expect(replay.availableCycles).toHaveLength(2);
    expect(replay.balls).toHaveLength(1);
    expect(replay.balls[0]?.aiCommentary).toBe('Crisp cover drive for four!');
    expect(queries.every((q) => q.trim().toUpperCase().startsWith('SELECT'))).toBe(
      true,
    );
  });
});
