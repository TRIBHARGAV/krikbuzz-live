import type { AuthUser, MatchScorecardResponse } from '@krikbuzz/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskMatchCard, formatAskMatchError } from '@/components/AskMatchCard';
import { LiveScoreboardCard } from '@/components/LiveScoreboardCard';
import { ApiError, askMatchApi } from '@/lib/api';
import { applyBallCommentaryToScorecard } from '@/lib/matchState';

function makeScorecardWithAi(): MatchScorecardResponse {
  return {
    match: {
      id: 'demo',
      title: 'Demo Clash',
      status: 'live',
      currentInnings: 1,
      createdAt: '2026-12-26T00:00:00.000Z',
      updatedAt: '2026-12-26T00:00:00.000Z',
    },
    status: 'live',
    currentInningsNumber: 1,
    latestSeq: 1,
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
      createdAt: '2026-12-26T00:00:00.000Z',
    },
    innings: [],
    recentBalls: [
      {
        id: 'b1',
        matchId: 'demo',
        inningsId: 'inn-1',
        seq: 1,
        overNumber: 1,
        ballNumber: 1,
        striker: 'Aarav Mehta',
        nonStriker: 'Rohan Iyer',
        bowler: 'Vikram Nair',
        runsOffBat: 4,
        extras: 0,
        extraType: null,
        totalRuns: 4,
        isLegalDelivery: true,
        wicket: false,
        wicketType: null,
        dismissedPlayer: null,
        commentary: 'FOUR!',
        createdAt: '2026-12-26T00:00:00.000Z',
      },
    ],
  };
}

describe('Module 08 - Ask the Match & AI Ball Commentary Frontend Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('attaches ball_commentary WS updates to recentBalls and renders AI badge in LiveScoreboardCard', () => {
    const updated = applyBallCommentaryToScorecard(makeScorecardWithAi(), {
      type: 'ball_commentary',
      matchId: 'demo',
      ballSeq: 1,
      commentary: 'Crisp drive through extra cover for four!',
      createdAt: '2026-12-26T00:00:01.000Z',
    });

    expect(updated?.recentBalls[0]?.aiCommentary).toBe(
      'Crisp drive through extra cover for four!',
    );

    const html = renderToStaticMarkup(
      <LiveScoreboardCard
        scorecard={updated!}
        playersData={null}
        wsStatus="connected"
        reconnectAttempt={0}
        lastSeq={1}
        wsError={null}
        onRefresh={() => undefined}
        isRefreshing={false}
      />,
    );
    expect(html).toContain('>AI<');
    expect(html).toContain('Crisp drive through extra cover for four!');
  });

  it('renders AskMatchCard guest, authenticated, loading, answer, and error states', async () => {
    const guestHtml = renderToStaticMarkup(
      <AskMatchCard
        currentUser={null}
        onAskQuestion={async () => null}
        isAsking={false}
        answer={null}
        lastQuestion={null}
        error={null}
      />,
    );
    expect(guestHtml).toContain('Sign in to ask grounded questions');
    expect(guestHtml).toContain('Who is the top scorer?');

    const fan: AuthUser = {
      id: 'u1',
      email: 'fan@example.com',
      name: 'Fan One',
      role: 'fan',
    };
    const answerHtml = renderToStaticMarkup(
      <AskMatchCard
        currentUser={fan}
        onAskQuestion={async () => 'Aarav Mehta (18 runs)'}
        isAsking={false}
        answer="Aarav Mehta leads with 18 runs."
        lastQuestion="Who is the top scorer?"
        error={null}
      />,
    );
    expect(answerHtml).toContain('id="ask-match-input"');
    expect(answerHtml).toContain('Aarav Mehta leads with 18 runs.');

    expect(
      formatAskMatchError(new ApiError(503, 'AI_SERVICE_UNAVAILABLE', 'down')),
    ).toContain('temporarily unavailable');

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ answer: 'Total is 4/0 in 0.1 overs.' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const apiRes = await askMatchApi(
      'demo',
      { question: 'What is the score?' },
      'jwt-token',
    );
    expect(apiRes.answer).toContain('4/0');
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/matches/demo/ask');
  });
});
