import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as inningsRepo from '../src/repositories/innings.repository';
import * as matchesRepo from '../src/repositories/matches.repository';
import { getMatchPlayersWithStats } from '../src/services/matchRead.service';
import { BallSimulator } from '../src/simulator/ballSimulator';

describe('Match-Cycle & Innings Isolation Unit Tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('isolates batting and bowling stats to the active innings and active cycle (TEST 1-5)', async () => {
    const now = new Date().toISOString();
    vi.spyOn(matchesRepo, 'findMatchById').mockResolvedValueOnce({
      id: 'demo',
      title: 'Demo Match',
      status: 'live',
      currentInnings: 2,
      createdAt: now,
      updatedAt: now,
    });

    vi.spyOn(inningsRepo, 'findInningsByMatchId').mockResolvedValueOnce([
      {
        id: 'cycle2-inn1',
        matchId: 'demo',
        inningsNumber: 1,
        battingTeam: 'Metro Strikers',
        bowlingTeam: 'Coastal Titans',
        totalRuns: 150,
        wickets: 5,
        legalBalls: 120,
        createdAt: now,
      },
      {
        id: 'cycle2-inn2',
        matchId: 'demo',
        inningsNumber: 2,
        battingTeam: 'Coastal Titans',
        bowlingTeam: 'Metro Strikers',
        totalRuns: 73,
        wickets: 1,
        legalBalls: 44,
        createdAt: now,
      },
    ]);

    const capturedQueries: Array<{ sql: string; params: unknown[] }> = [];
    const mockDb = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        capturedQueries.push({ sql, params });
        if (sql.includes('FROM players')) {
          return {
            rows: [
              {
                id: 'p1',
                name: 'Vikram Joshi',
                team: 'Coastal Titans',
                role: 'batter',
                created_at: now,
              },
              {
                id: 'p2',
                name: 'Aarav Mehta',
                team: 'Metro Strikers',
                role: 'bowler',
                created_at: now,
              },
            ],
          };
        }
        if (sql.includes('GROUP BY b.striker')) {
          return {
            rows: [
              {
                striker: 'Vikram Joshi',
                runs: 18,
                balls_faced: 12,
                fours: 2,
                sixes: 1,
              },
            ],
          };
        }
        if (sql.includes('GROUP BY b.bowler')) {
          return {
            rows: [
              {
                bowler: 'Aarav Mehta',
                legal_balls: 14,
                runs_conceded: 19,
                wickets: 1,
              },
            ],
          };
        }
        if (sql.includes('dismissed_player')) {
          return { rows: [] };
        }
        return { rows: [] };
      }),
    };

    const result = await getMatchPlayersWithStats('demo', mockDb);

    // Verify all 3 ball aggregation queries filter by active innings ID ('cycle2-inn2') AND active cycle
    const ballQueries = capturedQueries.filter((q) =>
      q.sql.includes('FROM balls b'),
    );
    expect(ballQueries).toHaveLength(3);
    for (const q of ballQueries) {
      expect(q.sql).toContain('b.innings_id = $2');
      expect(q.sql).toContain('b.cycle_id = m.current_cycle_id');
      expect(q.params).toEqual(['demo', 'cycle2-inn2']);
    }

    // Verify SQL cricket rules: wides excluded from balls_faced, run_out excluded from bowler wickets,
    // byes/leg-byes excluded from bowler runs_conceded
    const batSql = ballQueries.find((q) => q.sql.includes('GROUP BY b.striker'))?.sql;
    expect(batSql).toContain("extra_type IS DISTINCT FROM 'wide'");
    const bowlSql = ballQueries.find((q) => q.sql.includes('GROUP BY b.bowler'))?.sql;
    expect(bowlSql).toContain("extra_type IN ('wide', 'no_ball')");
    expect(bowlSql).toContain("wicket_type IS DISTINCT FROM 'run_out'");

    const batter = result.players.find((p) => p.name === 'Vikram Joshi');
    expect(batter?.batting).toEqual({
      runs: 18,
      ballsFaced: 12,
      fours: 2,
      sixes: 1,
      isOut: false,
    });

    const bowler = result.players.find((p) => p.name === 'Aarav Mehta');
    expect(bowler?.bowling).toEqual({
      legalBalls: 14,
      overs: '2.2',
      runsConceded: 19,
      wickets: 1,
    });
  });

  it('creates a new cycle and fresh innings rows on resetMatchCycleForLoop without deleting history (TEST 6-7)', async () => {
    const executedSql: Array<{ sql: string; params?: unknown[] }> = [];
    const mockPool = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        executedSql.push({ sql, params });
        if (sql.includes('SELECT current_cycle_id')) {
          return { rows: [{ current_cycle_id: 2 }] };
        }
        if (sql.includes('FROM innings')) {
          return {
            rows: [
              {
                innings_number: 1,
                batting_team: 'Metro Strikers',
                bowling_team: 'Coastal Titans',
              },
              {
                innings_number: 2,
                batting_team: 'Coastal Titans',
                bowling_team: 'Metro Strikers',
              },
            ],
          };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    const sim = new BallSimulator({ matchId: 'demo', pool: mockPool });
    await (
      sim as unknown as {
        resetMatchCycleForLoop: (pool: Pool) => Promise<void>;
      }
    ).resetMatchCycleForLoop(mockPool);

    // Must increment current_cycle_id to 3
    const updateMatch = executedSql.find((q) =>
      q.sql.includes('UPDATE matches'),
    );
    expect(updateMatch?.sql).toContain('current_cycle_id = $1');
    expect(updateMatch?.params).toEqual([3, 'demo']);

    // Must insert 2 fresh innings for cycle 3 and never DELETE or UPDATE old innings
    const insertInnings = executedSql.filter((q) =>
      q.sql.includes('INSERT INTO innings'),
    );
    expect(insertInnings).toHaveLength(2);
    expect(insertInnings[0]?.params).toEqual([
      'demo',
      3,
      1,
      'Metro Strikers',
      'Coastal Titans',
    ]);
    expect(insertInnings[1]?.params).toEqual([
      'demo',
      3,
      2,
      'Coastal Titans',
      'Metro Strikers',
    ]);
    expect(executedSql.some((q) => q.sql.includes('DELETE'))).toBe(false);
    expect(executedSql.some((q) => q.sql.includes('UPDATE innings'))).toBe(
      false,
    );
  });
});
