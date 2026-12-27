import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BallRecord } from '@krikbuzz/shared';
import { MatchReplayCard } from '@/components/MatchReplayCard';
import { fetchMatchReplay } from '@/lib/api';
import {
  getReplayIntervalMs,
  reconstructReplayScoreboard,
} from '@/lib/replayState';

function makeBall(
  seq: number,
  overrides: Partial<BallRecord> = {},
): BallRecord {
  return {
    id: `b-${seq}`,
    matchId: 'demo',
    inningsId: 'inn-1',
    seq,
    overNumber: 1,
    ballNumber: seq,
    striker: 'Aarav Mehta',
    nonStriker: 'Rohan Kulkarni',
    bowler: 'Kunal Chatterjee',
    runsOffBat: 1,
    extras: 0,
    extraType: null,
    totalRuns: 1,
    isLegalDelivery: true,
    wicket: false,
    wicketType: null,
    dismissedPlayer: null,
    commentary: `Ball ${seq}`,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('Match Replay Feature Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reconstructs scoreboard accurately from first delivery including wides, no-balls, boundaries, and wickets', () => {
    const balls: BallRecord[] = [
      makeBall(1, { runsOffBat: 4, totalRuns: 4 }),
      makeBall(2, {
        runsOffBat: 0,
        extras: 1,
        extraType: 'wide',
        totalRuns: 1,
        isLegalDelivery: false,
      }),
      makeBall(3, {
        runsOffBat: 6,
        extras: 1,
        extraType: 'no_ball',
        totalRuns: 7,
        isLegalDelivery: false,
      }),
      makeBall(4, {
        runsOffBat: 0,
        totalRuns: 0,
        wicket: true,
        wicketType: 'bowled',
        dismissedPlayer: 'Aarav Mehta',
      }),
    ];

    const pre = reconstructReplayScoreboard(balls, -1);
    expect(pre.totalRuns).toBe(0);
    expect(pre.overs).toBe('0.0');
    expect(pre.currentBall).toBeNull();

    const afterBall1 = reconstructReplayScoreboard(balls, 0);
    expect(afterBall1.totalRuns).toBe(4);
    expect(afterBall1.legalBalls).toBe(1);
    expect(afterBall1.overs).toBe('0.1');
    expect(afterBall1.fours).toBe(1);

    const afterWide = reconstructReplayScoreboard(balls, 1);
    expect(afterWide.totalRuns).toBe(5);
    expect(afterWide.extras).toBe(1);
    expect(afterWide.legalBalls).toBe(1);
    expect(afterWide.overs).toBe('0.1');

    const afterNoBallSix = reconstructReplayScoreboard(balls, 2);
    expect(afterNoBallSix.totalRuns).toBe(12);
    expect(afterNoBallSix.extras).toBe(2);
    expect(afterNoBallSix.sixes).toBe(1);
    expect(afterNoBallSix.legalBalls).toBe(1);

    const afterWicket = reconstructReplayScoreboard(balls, 3);
    expect(afterWicket.totalRuns).toBe(12);
    expect(afterWicket.wickets).toBe(1);
    expect(afterWicket.legalBalls).toBe(2);
    expect(afterWicket.overs).toBe('0.2');
    expect(afterWicket.recentBalls.map((b) => b.seq)).toEqual([4, 3, 2, 1]);

    // Does not mutate input balls array
    expect(balls.map((b) => b.seq)).toEqual([1, 2, 3, 4]);

    expect(getReplayIntervalMs(1)).toBe(1200);
    expect(getReplayIntervalMs(2)).toBe(600);
    expect(getReplayIntervalMs(4)).toBe(300);
  });

  it('builds /api/matches/:id/replay query string for cycleId and innings', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          matchId: 'demo',
          cycleId: 1,
          inningsNumber: 2,
          availableCycles: [],
          innings: null,
          balls: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await fetchMatchReplay('demo', { cycleId: 1, inningsNumber: 2 });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/matches/demo/replay?cycleId=1&innings=2',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('renders MatchReplayCard initial loading state cleanly', () => {
    const html = renderToStaticMarkup(<MatchReplayCard matchId="demo" />);
    expect(html).toContain('Match Replay');
    expect(html).toContain('Isolated Playback');
    expect(html).toContain('replay-loading');
  });
});
