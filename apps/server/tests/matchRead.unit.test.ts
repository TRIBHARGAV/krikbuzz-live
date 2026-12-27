import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import * as dbClient from '../src/db/client';
import * as aiCommentaryRepository from '../src/repositories/aiCommentary.repository';
import * as ballsRepository from '../src/repositories/balls.repository';
import * as inningsRepository from '../src/repositories/innings.repository';
import * as matchesRepository from '../src/repositories/matches.repository';

describe('Module 04 Stage 4.6 - Match & Scoreboard Read APIs Unit Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('GET /api/matches returns matches list and handles empty state cleanly', async () => {
    const spy = vi.spyOn(matchesRepository, 'listMatches').mockResolvedValueOnce([]);
    const emptyRes = await request(app).get('/api/matches');
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body).toEqual({ matches: [] });

    const now = new Date().toISOString();
    spy.mockResolvedValueOnce([
      {
        id: 'demo',
        title: 'Demo Match',
        status: 'live',
        currentInnings: 1,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    const listRes = await request(app).get('/api/matches');
    expect(listRes.status).toBe(200);
    expect(listRes.body.matches).toHaveLength(1);
    expect(listRes.body.matches[0].id).toBe('demo');
  });

  it('GET /api/matches/:id returns match + innings or 404 when missing', async () => {
    vi.spyOn(matchesRepository, 'findMatchById').mockResolvedValueOnce(null);
    const missingRes = await request(app).get('/api/matches/unknown-id');
    expect(missingRes.status).toBe(404);
    expect(missingRes.body.error.code).toBe('MATCH_NOT_FOUND');

    const now = new Date().toISOString();
    vi.spyOn(matchesRepository, 'findMatchById').mockResolvedValueOnce({
      id: 'demo',
      title: 'Demo Match',
      status: 'live',
      currentInnings: 1,
      createdAt: now,
      updatedAt: now,
    });
    vi.spyOn(inningsRepository, 'findInningsByMatchId').mockResolvedValueOnce([
      {
        id: 'inn-1',
        matchId: 'demo',
        inningsNumber: 1,
        battingTeam: 'Metro Strikers',
        bowlingTeam: 'Coastal Titans',
        totalRuns: 15,
        wickets: 1,
        legalBalls: 6,
        createdAt: now,
      },
    ]);

    const okRes = await request(app).get('/api/matches/demo');
    expect(okRes.status).toBe(200);
    expect(okRes.body.match.id).toBe('demo');
    expect(okRes.body.innings[0]).toMatchObject({
      overs: '1.0',
      currentRunRate: 15,
    });
  });

  it('GET /api/matches/:id/balls?since=<seq> validates query params and returns ascending balls', async () => {
    const invalidSince = await request(app).get('/api/matches/demo/balls?since=-5');
    expect(invalidSince.status).toBe(400);
    expect(invalidSince.body.error.code).toBe('VALIDATION_ERROR');

    const alphaSince = await request(app).get('/api/matches/demo/balls?since=abc');
    expect(alphaSince.status).toBe(400);

    const now = new Date().toISOString();
    vi.spyOn(matchesRepository, 'findMatchById').mockResolvedValueOnce({
      id: 'demo',
      title: 'Demo Match',
      status: 'live',
      currentInnings: 1,
      createdAt: now,
      updatedAt: now,
    });
    const findBallsSpy = vi
      .spyOn(ballsRepository, 'findBallsAfterSeq')
      .mockResolvedValueOnce([
        {
          id: 'b2',
          matchId: 'demo',
          inningsId: 'inn-1',
          seq: 2,
          overNumber: 1,
          ballNumber: 2,
          striker: 'Aarav Mehta',
          nonStriker: 'Rohan Kulkarni',
          bowler: 'Kunal Chatterjee',
          runsOffBat: 4,
          extras: 0,
          extraType: null,
          totalRuns: 4,
          isLegalDelivery: true,
          wicket: false,
          wicketType: null,
          dismissedPlayer: null,
          commentary: 'Four!',
          createdAt: now,
        },
      ]);
    vi.spyOn(aiCommentaryRepository, 'findAiCommentaryByMatch').mockResolvedValueOnce(
      [],
    );

    const okRes = await request(app).get('/api/matches/demo/balls?since=1');
    expect(okRes.status).toBe(200);
    expect(findBallsSpy).toHaveBeenCalledWith('demo', 1, 200, expect.anything());
    expect(okRes.body).toEqual({
      balls: [
        expect.objectContaining({
          seq: 2,
          runsOffBat: 4,
        }),
      ],
    });
  });

  it('GET /api/matches/:id/scorecard returns required scoreboard fields and 404 for missing match', async () => {
    vi.spyOn(aiCommentaryRepository, 'findAiCommentaryByMatch').mockResolvedValue(
      [],
    );
    vi.spyOn(inningsRepository, 'getMatchScorecard').mockResolvedValueOnce(null);
    const missingRes = await request(app).get('/api/matches/nope/scorecard');
    expect(missingRes.status).toBe(404);

    const now = new Date().toISOString();
    vi.spyOn(inningsRepository, 'getMatchScorecard').mockResolvedValueOnce({
      match: {
        id: 'demo',
        title: 'Demo Match',
        status: 'live',
        currentInnings: 1,
        createdAt: now,
        updatedAt: now,
      },
      innings: [
        {
          id: 'inn-1',
          matchId: 'demo',
          inningsNumber: 1,
          battingTeam: 'Metro Strikers',
          bowlingTeam: 'Coastal Titans',
          totalRuns: 19,
          wickets: 1,
          legalBalls: 7,
          createdAt: now,
        },
      ],
      players: [],
      recentBalls: [],
    });
    vi.spyOn(ballsRepository, 'getLatestBallSeq').mockResolvedValueOnce(8);

    const okRes = await request(app).get('/api/matches/demo/scorecard');
    expect(okRes.status).toBe(200);
    expect(okRes.body).toMatchObject({
      status: 'live',
      currentInningsNumber: 1,
      latestSeq: 8,
      currentInnings: {
        totalRuns: 19,
        wickets: 1,
        legalBalls: 7,
        overs: '1.1',
        currentRunRate: 16.29,
        inningsNumber: 1,
        battingTeam: 'Metro Strikers',
        bowlingTeam: 'Coastal Titans',
      },
    });
  });

  it('GET /api/matches/:id/players aggregates persisted stats without N+1 queries', async () => {
    const now = new Date().toISOString();
    vi.spyOn(matchesRepository, 'findMatchById').mockResolvedValueOnce({
      id: 'demo',
      title: 'Demo Match',
      status: 'live',
      currentInnings: 1,
      createdAt: now,
      updatedAt: now,
    });
    vi.spyOn(inningsRepository, 'findInningsByMatchId').mockResolvedValueOnce([
      {
        id: 'inn-1',
        matchId: 'demo',
        inningsNumber: 1,
        battingTeam: 'Metro Strikers',
        bowlingTeam: 'Coastal Titans',
        totalRuns: 10,
        wickets: 1,
        legalBalls: 6,
        createdAt: now,
      },
    ]);

    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM players')) {
        return {
          rows: [
            {
              id: 'p1',
              name: 'Aarav Mehta',
              team: 'Metro Strikers',
              role: 'batter',
              created_at: now,
            },
            {
              id: 'p2',
              name: 'Kunal Chatterjee',
              team: 'Coastal Titans',
              role: 'bowler',
              created_at: now,
            },
          ],
          rowCount: 2,
        };
      }
      if (sql.includes('GROUP BY b.striker') || sql.includes('GROUP BY striker')) {
        return {
          rows: [
            {
              striker: 'Aarav Mehta',
              runs: 10,
              balls_faced: 5,
              fours: 2,
              sixes: 0,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('GROUP BY b.bowler') || sql.includes('GROUP BY bowler')) {
        return {
          rows: [
            {
              bowler: 'Kunal Chatterjee',
              legal_balls: 6,
              runs_conceded: 10,
              wickets: 1,
            },
          ],
          rowCount: 1,
        };
      }
      return {
        rows: [{ dismissed_player: 'Aarav Mehta' }],
        rowCount: 1,
      };
    });

    vi.spyOn(dbClient, 'getDbPool').mockReturnValue({
      query: queryMock,
    } as unknown as ReturnType<typeof dbClient.getDbPool>);

    const res = await request(app).get('/api/matches/demo/players');
    expect(res.status).toBe(200);
    expect(res.body.matchId).toBe('demo');
    expect(res.body.players).toEqual([
      {
        playerId: 'p1',
        name: 'Aarav Mehta',
        team: 'Metro Strikers',
        role: 'batter',
        batting: { runs: 10, ballsFaced: 5, fours: 2, sixes: 0, isOut: true },
        bowling: { legalBalls: 0, overs: '0.0', runsConceded: 0, wickets: 0 },
      },
      {
        playerId: 'p2',
        name: 'Kunal Chatterjee',
        team: 'Coastal Titans',
        role: 'bowler',
        batting: { runs: 0, ballsFaced: 0, fours: 0, sixes: 0, isOut: false },
        bowling: { legalBalls: 6, overs: '1.0', runsConceded: 10, wickets: 1 },
      },
    ]);
  });
});
