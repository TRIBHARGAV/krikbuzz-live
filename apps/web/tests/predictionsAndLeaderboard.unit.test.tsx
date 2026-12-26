import type {
  AuthUser,
  MatchLeaderboardResponse,
  MatchScorecardResponse,
  PredictionRecord,
} from '@krikbuzz/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/components/AuthProvider';
import { LeaderboardCard } from '@/components/LeaderboardCard';
import { Navbar } from '@/components/Navbar';
import { OverPredictionsCard } from '@/components/OverPredictionsCard';
import {
  ApiError,
  fetchMatchLeaderboard,
  fetchMyPredictions,
  loginUser,
  signupUser,
  submitPredictionApi,
} from '@/lib/api';
import { isJwtExpired } from '@/lib/auth';
import { getOverPredictionWindow } from '@/lib/matchState';

function makeFakeJwt(expSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString(
    'base64url',
  );
  const payload = Buffer.from(
    JSON.stringify({ sub: 'user-1', role: 'fan', exp: expSeconds }),
  ).toString('base64url');
  return `${header}.${payload}.sig`;
}

function makeScorecard(legalBalls: number, status: 'live' | 'completed' = 'live'): MatchScorecardResponse {
  return {
    match: {
      id: 'demo',
      title: 'Metro Strikers vs Coastal Titans',
      status,
      currentInnings: 1,
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    },
    status,
    currentInningsNumber: 1,
    latestSeq: legalBalls,
    currentInnings: {
      id: 'inn-1',
      matchId: 'demo',
      inningsNumber: 1,
      battingTeam: 'Metro Strikers',
      bowlingTeam: 'Coastal Titans',
      totalRuns: 14,
      wickets: 0,
      legalBalls,
      overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
      currentRunRate: 6,
      createdAt: '2026-12-25T10:00:00.000Z',
    },
    innings: [],
    recentBalls: [],
  };
}

describe('Module 06 Stage 6.3 - Frontend Auth, Predictions & Leaderboard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('detects expired and active JWT tokens safely on the client', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    expect(isJwtExpired(makeFakeJwt(nowSec - 60))).toBe(true);
    expect(isJwtExpired(makeFakeJwt(nowSec + 3600))).toBe(false);
    expect(isJwtExpired('malformed')).toBe(true);
  });

  it('integrates auth, prediction submission, duplicate 409 error, and leaderboard APIs', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        token: 'jwt-token',
        user: {
          id: 'u1',
          email: 'fan@example.com',
          name: 'Fan One',
          role: 'fan',
        },
      }),
    });
    const loginRes = await loginUser({
      email: 'fan@example.com',
      password: 'Password123!',
    });
    expect(loginRes.token).toBe('jwt-token');

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        token: 'jwt-token-2',
        user: {
          id: 'u2',
          email: 'newfan@example.com',
          name: 'New Fan',
          role: 'fan',
        },
      }),
    });
    const signupRes = await signupUser({
      name: 'New Fan',
      email: 'newfan@example.com',
      password: 'Password123!',
    });
    expect(signupRes.user.role).toBe('fan');

    // Duplicate prediction -> ApiError 409
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({
        error: {
          code: 'DUPLICATE_PREDICTION',
          message: 'You have already submitted a prediction for this over',
        },
      }),
    });
    await expect(
      submitPredictionApi(
        { matchId: 'demo', inningsNumber: 1, overNumber: 2, bucket: '6-10' },
        'jwt-token',
      ),
    ).rejects.toThrow(ApiError);

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ matchId: 'demo', predictions: [] }),
    });
    await fetchMyPredictions('demo', 'jwt-token');

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        matchId: 'demo',
        leaderboard: [],
        pagination: { limit: 10, offset: 0, totalEntries: 0, hasMore: false },
      }),
    });
    await fetchMatchLeaderboard('demo', { limit: 10, offset: 0 });

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      '/api/auth/login',
      '/api/auth/signup',
      '/api/predictions',
      '/api/predictions/me?matchId=demo',
      '/api/predictions/demo/leaderboard?limit=10&offset=0',
    ]);
  });

  it('computes open vs locked overs accurately from legalBalls and match completion', () => {
    const startOfOver2 = getOverPredictionWindow(makeScorecard(6));
    expect(startOfOver2.currentOver).toBe(2);
    expect(startOfOver2.hasBallInCurrentOver).toBe(false);
    expect(startOfOver2.upcomingOvers).toEqual([2, 3, 4]);

    const midOver2 = getOverPredictionWindow(makeScorecard(8));
    expect(midOver2.currentOver).toBe(2);
    expect(midOver2.hasBallInCurrentOver).toBe(true);
    expect(midOver2.upcomingOvers).toEqual([3, 4, 5]);

    const completed = getOverPredictionWindow(makeScorecard(120, 'completed'));
    expect(completed.isMatchClosed).toBe(true);
    expect(completed.upcomingOvers).toEqual([]);
  });

  it('renders OverPredictionsCard with locked banner, My Predictions, and live scored notification', () => {
    const user: AuthUser = {
      id: 'u1',
      email: 'fan@example.com',
      name: 'Alpha Fan',
      role: 'fan',
    };
    const predictions: PredictionRecord[] = [
      {
        id: 'p1',
        matchId: 'demo',
        userId: 'u1',
        inningsNumber: 1,
        overNumber: 1,
        bucket: '6-10',
        points: 10,
        status: 'scored',
        scoredAt: '2026-12-25T10:05:00.000Z',
        createdAt: '2026-12-25T10:01:00.000Z',
      },
      {
        id: 'p2',
        matchId: 'demo',
        userId: 'u1',
        inningsNumber: 1,
        overNumber: 3,
        bucket: '11+',
        points: 0,
        status: 'pending',
        scoredAt: null,
        createdAt: '2026-12-25T10:06:00.000Z',
      },
    ];

    const html = renderToStaticMarkup(
      <OverPredictionsCard
        scorecard={makeScorecard(8)}
        user={user}
        myPredictions={predictions}
        myPredictionsLoading={false}
        myPredictionsError={null}
        overStats={{
          matchId: 'demo',
          inningsNumber: 1,
          overNumber: 3,
          totalPredictions: 5,
          scoredPredictions: 0,
          pendingPredictions: 5,
          totalPointsAwarded: 0,
          buckets: [
            { bucket: '0-5', count: 1 },
            { bucket: '6-10', count: 2 },
            { bucket: '11+', count: 2 },
          ],
        }}
        lastScoredEvent={{
          type: 'prediction_over_scored',
          matchId: 'demo',
          inningsNumber: 1,
          overNumber: 1,
          actualRuns: 8,
          actualBucket: '6-10',
          scoredCount: 3,
          totalPointsAwarded: 16,
          leaderboardUpdated: true,
        }}
        selectedOver={3}
        onSelectOver={() => undefined}
        onSubmitPrediction={async () => undefined}
        isSubmitting={false}
        submitError={null}
        submitSuccess={null}
      />,
    );

    expect(html).toContain('Over 2 is underway and locked');
    expect(html).toContain('Over 1 scored:');
    expect(html).toContain('Total Earned: 10 pts');
    expect(html).toContain('My Predictions');
    expect(html).toContain('Submitted for Over 3');
  });

  it('renders LeaderboardCard loading, empty, error, pagination, and current-user highlight states', () => {
    const loadingHtml = renderToStaticMarkup(
      <LeaderboardCard
        leaderboardData={null}
        currentUserId={null}
        loading={true}
        error={null}
        onPageChange={() => undefined}
        onRefresh={() => undefined}
      />,
    );
    expect(loadingHtml).toContain('data-testid="leaderboard-loading"');

    const errorHtml = renderToStaticMarkup(
      <LeaderboardCard
        leaderboardData={null}
        currentUserId={null}
        loading={false}
        error="Failed to fetch leaderboard"
        onPageChange={() => undefined}
        onRefresh={() => undefined}
      />,
    );
    expect(errorHtml).toContain('Failed to fetch leaderboard');

    const emptyHtml = renderToStaticMarkup(
      <LeaderboardCard
        leaderboardData={{
          matchId: 'demo',
          leaderboard: [],
          pagination: { limit: 10, offset: 0, totalEntries: 0, hasMore: false },
        }}
        currentUserId={null}
        loading={false}
        error={null}
        onPageChange={() => undefined}
        onRefresh={() => undefined}
      />,
    );
    expect(emptyHtml).toContain('No predictions have been ranked');

    const lbData: MatchLeaderboardResponse = {
      matchId: 'demo',
      leaderboard: [
        {
          rank: 1,
          userId: 'u1',
          name: 'Alpha Fan',
          totalPoints: 20,
          predictionsCount: 2,
          scoredPredictionsCount: 2,
        },
        {
          rank: 2,
          userId: 'u2',
          name: 'Beta Fan',
          totalPoints: 10,
          predictionsCount: 2,
          scoredPredictionsCount: 2,
        },
      ],
      pagination: { limit: 2, offset: 0, totalEntries: 4, hasMore: true },
    };
    const activeHtml = renderToStaticMarkup(
      <LeaderboardCard
        leaderboardData={lbData}
        currentUserId="u1"
        loading={false}
        error={null}
        onPageChange={() => undefined}
        onRefresh={() => undefined}
      />,
    );
    expect(activeHtml).toContain('data-testid="leaderboard-current-user-row"');
    expect(activeHtml).toContain('You');
    expect(activeHtml).toContain('Showing 1–2 of 4');
    expect(activeHtml).toContain('Next');
  });

  it('renders Navbar with lg breakpoint, nowrap links, and single Active badge in mobile drawer', () => {
    const html = renderToStaticMarkup(
      <AuthProvider>
        <Navbar apiStatus="connected" />
      </AuthProvider>,
    );

    expect(html).toContain('lg:flex');
    expect(html).toContain('lg:hidden');
    expect(html).toContain('whitespace-nowrap');

    // Only Match Centre should have the "Active" badge initially in the mobile drawer
    const activeBadgeMatches = html.match(/>Active</g) ?? [];
    expect(activeBadgeMatches).toHaveLength(1);
  });
});
