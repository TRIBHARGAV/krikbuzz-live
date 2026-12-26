import type {
  BallRecord,
  ChatMessageRecord,
  MatchPlayersResponse,
  MatchScorecardResponse,
  WsBallDeliveryMessage,
} from '@krikbuzz/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectionErrorState } from '@/components/ConnectionErrorState';
import { LiveScoreboardCard } from '@/components/LiveScoreboardCard';
import { MatchEmptyState } from '@/components/MatchEmptyState';
import { ScoreboardSkeleton } from '@/components/ScoreboardSkeleton';
import { WsStatusBadge } from '@/components/WsStatusBadge';
import {
  fetchMatchBallsSince,
  fetchMatchChatMessages,
  fetchMatchDetail,
  fetchMatches,
  fetchMatchPlayers,
  fetchMatchScorecard,
} from '@/lib/api';
import {
  applyBallDeliveryToScorecard,
  applyMatchStatusToScorecard,
  calculateReconnectDelayMs,
  mergeChatMessages,
  mergeMissedBallsIntoScorecard,
  resolveWebSocketUrl,
} from '@/lib/matchState';

function makeBall(seq: number, runsOffBat = 4): BallRecord {
  return {
    id: `ball-${seq}`,
    matchId: 'demo',
    inningsId: 'inn-1',
    seq,
    overNumber: 1,
    ballNumber: seq,
    striker: 'Aarav Mehta (Demo)',
    nonStriker: 'Rohan Kulkarni (Demo)',
    bowler: 'Kunal Chatterjee (Demo)',
    runsOffBat,
    extras: 0,
    extraType: null,
    totalRuns: runsOffBat,
    isLegalDelivery: true,
    wicket: false,
    wicketType: null,
    dismissedPlayer: null,
    commentary: `Shot for ${runsOffBat}`,
    createdAt: '2026-12-25T13:00:00.000Z',
  };
}

function makeScorecard(latestSeq = 1): MatchScorecardResponse {
  return {
    match: {
      id: 'demo',
      title: 'Demo T20 Clash: Metro Strikers vs Coastal Titans (Demo)',
      status: 'live',
      currentInnings: 1,
      createdAt: '2026-12-25T13:00:00.000Z',
      updatedAt: '2026-12-25T13:00:00.000Z',
    },
    status: 'live',
    currentInningsNumber: 1,
    currentInnings: {
      id: 'inn-1',
      matchId: 'demo',
      inningsNumber: 1,
      battingTeam: 'Metro Strikers',
      bowlingTeam: 'Coastal Titans',
      totalRuns: 4,
      wickets: 0,
      legalBalls: 1,
      overs: '0.1',
      currentRunRate: 24,
      createdAt: '2026-12-25T13:00:00.000Z',
    },
    innings: [
      {
        id: 'inn-1',
        matchId: 'demo',
        inningsNumber: 1,
        battingTeam: 'Metro Strikers',
        bowlingTeam: 'Coastal Titans',
        totalRuns: 4,
        wickets: 0,
        legalBalls: 1,
        overs: '0.1',
        currentRunRate: 24,
        createdAt: '2026-12-25T13:00:00.000Z',
      },
    ],
    latestSeq,
    recentBalls: [makeBall(1, 4)],
    players: [],
  };
}

describe('Module 05 Stage 5.3 - Frontend Match Centre & WebSocket State', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('resolves WebSocket URL and calculates exponential backoff with jitter', () => {
    expect(resolveWebSocketUrl()).toBe('ws://localhost:4000/ws');

    vi.stubEnv('NEXT_PUBLIC_WS_URL', 'wss://live.krikbuzz.example/ws');
    expect(resolveWebSocketUrl()).toBe('wss://live.krikbuzz.example/ws');

    expect(calculateReconnectDelayMs(0, () => 0)).toBe(1000);
    expect(calculateReconnectDelayMs(1, () => 0.5)).toBe(2250);
    expect(calculateReconnectDelayMs(5, () => 0)).toBe(30000);
  });

  it('applies live ball deliveries and prevents duplicate sequence updates', () => {
    const initial = makeScorecard(1);
    const delivery2: WsBallDeliveryMessage = {
      type: 'ball_delivery',
      matchId: 'demo',
      seq: 2,
      ball: makeBall(2, 6),
      innings: {
        totalRuns: 10,
        wickets: 0,
        legalBalls: 2,
        extras: 0,
        runsOffBat: 10,
        overs: '0.2',
        currentRunRate: 30,
        inningsCompleted: false,
      },
    };

    const updated = applyBallDeliveryToScorecard(initial, delivery2);
    expect(updated?.latestSeq).toBe(2);
    expect(updated?.currentInnings?.totalRuns).toBe(10);
    expect(updated?.currentInnings?.overs).toBe('0.2');
    expect(updated?.recentBalls.map((b) => b.seq)).toEqual([2, 1]);

    // Duplicate delivery seq=2 or older seq=1 must be ignored
    const duplicate = applyBallDeliveryToScorecard(updated, delivery2);
    expect(duplicate).toBe(updated);

    const statusUpdated = applyMatchStatusToScorecard(updated, {
      type: 'match_status',
      matchId: 'demo',
      status: 'completed',
      currentInnings: 1,
    });
    expect(statusUpdated?.status).toBe('completed');
  });

  it('merges missed balls cleanly during REST reconciliation', () => {
    const card = makeScorecard(1);
    const merged = mergeMissedBallsIntoScorecard(card, [
      makeBall(2, 1),
      makeBall(3, 4),
      makeBall(1, 4), // duplicate
    ]);

    expect(merged.latestSeq).toBe(3);
    expect(merged.recentBalls.map((b) => b.seq)).toEqual([3, 2, 1]);
  });

  it('calls backend match read APIs with expected paths and throws on HTTP error', async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => ({ url }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    await fetchMatches();
    await fetchMatchDetail('demo');
    await fetchMatchScorecard('demo');
    await fetchMatchBallsSince('demo', 5);
    await fetchMatchPlayers('demo');

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      '/api/matches',
      '/api/matches/demo',
      '/api/matches/demo/scorecard',
      '/api/matches/demo/balls?since=5',
      '/api/matches/demo/players',
    ]);

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: async () => ({}),
    });
    await expect(fetchMatchScorecard('missing')).rejects.toThrow('HTTP 404');
  });

  it('renders loading, empty, error, reconnecting badge, and live scoreboard components', () => {
    const loadingHtml = renderToStaticMarkup(<ScoreboardSkeleton />);
    expect(loadingHtml).toContain('data-testid="scoreboard-skeleton"');

    const emptyHtml = renderToStaticMarkup(
      <MatchEmptyState
        lastCheckedAt="18:45:00"
        onRefresh={() => undefined}
        isRefreshing={false}
      />,
    );
    expect(emptyHtml).toContain('No active matches right now');

    const errorHtml = renderToStaticMarkup(
      <ConnectionErrorState
        errorMessage="API responded with HTTP 500"
        lastCheckedAt="18:45:00"
        isRetrying={false}
        onRetry={() => undefined}
      />,
    );
    expect(errorHtml).toContain('Unable to reach Krikbuzz Live API');
    expect(errorHtml).toContain('Retry connection');

    const reconnectingHtml = renderToStaticMarkup(
      <WsStatusBadge status="reconnecting" reconnectAttempt={2} />,
    );
    expect(reconnectingHtml).toContain('Reconnecting (2)');

    const playersData: MatchPlayersResponse = {
      matchId: 'demo',
      players: [
        {
          playerId: 'p1',
          name: 'Aarav Mehta (Demo)',
          team: 'Metro Strikers',
          role: 'batter',
          batting: {
            runs: 4,
            ballsFaced: 1,
            fours: 1,
            sixes: 0,
            isOut: false,
          },
          bowling: {
            legalBalls: 0,
            overs: '0.0',
            runsConceded: 0,
            wickets: 0,
          },
        },
      ],
    };

    const scoreboardHtml = renderToStaticMarkup(
      <LiveScoreboardCard
        scorecard={makeScorecard(1)}
        playersData={playersData}
        wsStatus="connected"
        reconnectAttempt={0}
        lastSeq={1}
        wsError={null}
        onRefresh={() => undefined}
        isRefreshing={false}
      />,
    );

    expect(scoreboardHtml).toContain('Metro Strikers');
    expect(scoreboardHtml).toContain('Coastal Titans');
    expect(scoreboardHtml).toContain('4/0');
    expect(scoreboardHtml).toContain('0.1');
    expect(scoreboardHtml).toContain('24.00');
    expect(scoreboardHtml).toContain('Live Stream');
    expect(scoreboardHtml).toContain('Aarav Mehta (Demo)');
  });

  it('applies match_status updates and ignores mismatched matchId events', () => {
    const base = makeScorecard(2);

    const statusUpdated = applyMatchStatusToScorecard(base, {
      type: 'match_status',
      matchId: 'demo',
      status: 'completed',
      currentInnings: 1,
    });
    expect(statusUpdated?.status).toBe('completed');
    expect(statusUpdated?.match.status).toBe('completed');

    const ignoredStatus = applyMatchStatusToScorecard(base, {
      type: 'match_status',
      matchId: 'other-match',
      status: 'completed',
      currentInnings: 1,
    });
    expect(ignoredStatus).toBe(base);

    const ignoredDelivery = applyBallDeliveryToScorecard(base, {
      type: 'ball_delivery',
      matchId: 'other-match',
      seq: 3,
      ball: makeBall(3, 6),
      innings: {
        inningsNumber: 1,
        totalRuns: 10,
        wickets: 0,
        legalBalls: 3,
        overs: '0.3',
        currentRunRate: 20,
      },
    });
    expect(ignoredDelivery).toBe(base);
  });

  it('deduplicates and orders chat history and live WebSocket chat_message events chronologically', async () => {
    const historyMsg: ChatMessageRecord = {
      id: 'c1',
      matchId: 'demo',
      userId: 'u1',
      userName: 'Fan 1',
      userRole: 'fan',
      text: 'First!',
      moderationStatus: 'approved',
      createdAt: '2026-12-26T02:00:00.000Z',
    };

    const merged = mergeChatMessages(
      [historyMsg],
      [
        // Duplicate of c1 from REST/WS overlap
        {
          id: 'c1',
          matchId: 'demo',
          userId: 'u1',
          userName: 'Fan 1',
          userRole: 'fan',
          text: 'First!',
          createdAt: '2026-12-26T02:00:00.000Z',
        },
        // Newer message
        {
          id: 'c2',
          matchId: 'demo',
          userId: 'u2',
          userName: 'Fan 2',
          userRole: 'fan',
          text: 'Second!',
          createdAt: '2026-12-26T02:00:05.000Z',
        },
      ],
    );

    expect(merged.map((m) => m.id)).toEqual(['c1', 'c2']);
    expect(merged[1]?.moderationStatus).toBe('approved');

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        matchId: 'demo',
        messages: [historyMsg],
        pagination: { limit: 30, nextCursor: null, hasMore: false },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const res = await fetchMatchChatMessages('demo', { limit: 30 });
    expect(res.messages).toHaveLength(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      '/api/chat/demo/messages?limit=30',
    );
  });
});
