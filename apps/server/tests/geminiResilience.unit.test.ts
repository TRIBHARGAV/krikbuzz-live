import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  answerMatchQuestionFromDb,
  askTheMatch,
} from '../src/ai/askMatch.service';
import {
  enqueueBallCommentary,
  generateAndPersistBallCommentary,
  recoverMissingBallCommentary,
  resetCommentaryThrottle,
} from '../src/ai/commentary.service';
import {
  isGeminiInCooldown,
  normalizeGeminiModel,
  resetGeminiCooldown,
} from '../src/ai/geminiClient';
import {
  getModerationProviderDiagnostics,
  moderateChatMessage,
} from '../src/ai/moderation.service';
import * as aiCommentaryRepo from '../src/repositories/aiCommentary.repository';
import type { PersistDeliveryResult } from '../src/services/deliveryPersistence.service';
import * as matchReadService from '../src/services/matchRead.service';

function makeSampleDelivery(seq = 1): PersistDeliveryResult {
  return {
    duplicate: false,
    ball: {
      id: `ball-${seq}`,
      matchId: 'demo',
      inningsId: 'inn-1',
      seq,
      overNumber: 1,
      ballNumber: 1,
      striker: 'Aarav Sharma',
      nonStriker: 'Rohan Verma',
      bowler: 'Vikram Rao',
      runsOffBat: 4,
      extras: 0,
      extraType: null,
      totalRuns: 4,
      isLegalDelivery: true,
      wicket: false,
      wicketType: null,
      dismissedPlayer: null,
      commentary: 'Four runs!',
      idempotencyKey: `key-${seq}`,
      createdAt: new Date().toISOString(),
    },
    innings: {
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
      inningsCompleted: false,
      createdAt: new Date().toISOString(),
    },
  };
}

describe('Gemini Quota Resilience & Deterministic DB Fallback', () => {
  beforeEach(() => {
    resetGeminiCooldown();
    resetCommentaryThrottle();
    vi.restoreAllMocks();
  });

  it('normalizes model names by trimming whitespace and stripping models/ prefix', () => {
    expect(normalizeGeminiModel('  models/gemini-2.5-flash  ')).toBe(
      'gemini-2.5-flash',
    );
    expect(normalizeGeminiModel('')).toBe('gemini-2.5-flash');
    expect(normalizeGeminiModel('gemini-2.5-pro')).toBe('gemini-2.5-pro');
  });

  it('does not retry on 429 and skips commentary requests during cooldown', async () => {
    vi.spyOn(aiCommentaryRepo, 'findAiCommentaryByBall').mockResolvedValue(
      null,
    );
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 }),
    );

    const first = await generateAndPersistBallCommentary(makeSampleDelivery(1), {
      apiKey: 'test-key',
      maxAttempts: 3,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(first).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isGeminiInCooldown('commentary')).toBe(true);

    // Subsequent delivery during cooldown must not invoke fetch at all
    const second = await generateAndPersistBallCommentary(
      makeSampleDelivery(2),
      {
        apiKey: 'test-key',
        maxAttempts: 3,
        fetchImpl: fetchMock as unknown as typeof fetch,
      },
    );

    expect(second).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('answers factual numerical questions from PostgreSQL data when Gemini returns 429', async () => {
    vi.spyOn(matchReadService, 'getMatchScoreboard').mockResolvedValue({
      match: {
        id: 'demo',
        title: 'Metro Strikers vs Coastal Titans',
        status: 'live',
        currentInnings: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      status: 'live',
      currentInningsNumber: 1,
      currentInnings: {
        id: 'inn-1',
        matchId: 'demo',
        inningsNumber: 1,
        battingTeam: 'Metro Strikers',
        bowlingTeam: 'Coastal Titans',
        totalRuns: 52,
        wickets: 2,
        legalBalls: 36,
        overs: '6.0',
        currentRunRate: 8.67,
        createdAt: new Date().toISOString(),
      },
      innings: [],
      recentBalls: [makeSampleDelivery(36).ball],
      latestSeq: 36,
    });

    vi.spyOn(matchReadService, 'getMatchPlayersWithStats').mockResolvedValue({
      matchId: 'demo',
      players: [
        {
          id: 'p1',
          name: 'Aarav Sharma',
          team: 'Metro Strikers',
          role: 'batter',
          createdAt: new Date().toISOString(),
          batting: {
            runs: 31,
            ballsFaced: 19,
            fours: 4,
            sixes: 1,
            isOut: false,
          },
          bowling: {
            overs: '0.0',
            legalBalls: 0,
            runsConceded: 0,
            wickets: 0,
          },
        },
        {
          id: 'p2',
          name: 'Vikram Rao',
          team: 'Coastal Titans',
          role: 'bowler',
          createdAt: new Date().toISOString(),
          batting: {
            runs: 0,
            ballsFaced: 0,
            fours: 0,
            sixes: 0,
            isOut: false,
          },
          bowling: {
            overs: '2.0',
            legalBalls: 12,
            runsConceded: 14,
            wickets: 2,
          },
        },
      ],
    });

    const fetch429 = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 }),
    );

    const topScorerRes = await askTheMatch('demo', 'Who is the top scorer?', {
      apiKey: 'test-key',
      fetchImpl: fetch429 as unknown as typeof fetch,
    });
    expect(topScorerRes.answer).toContain('Aarav Sharma');
    expect(topScorerRes.answer).toContain('31 runs');

    const scoreRes = await askTheMatch('demo', 'What is the current score?', {
      apiKey: 'test-key',
      fetchImpl: fetch429 as unknown as typeof fetch,
    });
    expect(scoreRes.answer).toContain('52/2');
    expect(scoreRes.answer).toContain('6.0 overs');

    const crrRes = await askTheMatch('demo', 'What is the current run rate?', {
      apiKey: 'test-key',
      fetchImpl: fetch429 as unknown as typeof fetch,
    });
    expect(crrRes.answer).toContain('8.67');

    // Recent deliveries question returns actual persisted deliveries
    const recentRes = await askTheMatch(
      'demo',
      'What happened in recent deliveries?',
      {
        apiKey: 'test-key',
        fetchImpl: fetch429 as unknown as typeof fetch,
      },
    );
    expect(recentRes.answer).toContain('Recent deliveries:');
    expect(recentRes.answer).toContain('Aarav Sharma');
    expect(recentRes.answer).toContain('Vikram Rao');

    // Off-topic question receives deterministic refusal rather than 503
    const weatherRes = await askTheMatch(
      'demo',
      'What is the weather in Mumbai?',
      {
        apiKey: 'test-key',
        fetchImpl: fetch429 as unknown as typeof fetch,
      },
    );
    expect(weatherRes.answer).toContain(
      'only answers questions about persisted match data',
    );
  });

  it('keeps chat moderation fail-closed (503) on 429 and during cooldown', async () => {
    const fetch429 = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 }),
    );

    await expect(
      moderateChatMessage('Great six!', {
        matchId: 'demo',
        apiKey: 'test-key',
        fetchImpl: fetch429 as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'MODERATION_UNAVAILABLE',
    });

    expect(isGeminiInCooldown('moderation')).toBe(true);

    // During cooldown, fails closed without calling fetch again
    await expect(
      moderateChatMessage('Great six!', {
        matchId: 'demo',
        apiKey: 'test-key',
        fetchImpl: fetch429 as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'MODERATION_UNAVAILABLE',
    });
    expect(fetch429).toHaveBeenCalledTimes(1);
  });

  it('returns null from answerMatchQuestionFromDb for non-DB questions', () => {
    const answer = answerMatchQuestionFromDb('Who will win the IPL next year?', {
      match: {
        id: 'demo',
        title: 'Demo',
        status: 'live',
        currentInningsNumber: 1,
        latestSeq: 1,
      },
      currentInnings: null,
      inningsSummary: [],
      topBatters: [],
      topBowlers: [],
      recentDeliveries: [],
    });
    expect(answer).toBeNull();
  });

  it('isolates commentary 429 cooldown from chat moderation and supports secondary moderation fallback', async () => {
    vi.spyOn(aiCommentaryRepo, 'findAiCommentaryByBall').mockResolvedValue(
      null,
    );

    // Trigger 429 in commentary bucket
    const commentary429 = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 }),
    );
    await generateAndPersistBallCommentary(makeSampleDelivery(10), {
      apiKey: 'test-key',
      fetchImpl: commentary429 as unknown as typeof fetch,
    });
    expect(isGeminiInCooldown('commentary')).toBe(true);
    expect(isGeminiInCooldown('moderation')).toBe(false);

    // Moderation bucket is still active and succeeds independently
    const moderationOk = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      isAllowed: true,
                      category: null,
                      reason: 'Clean cricket banter',
                      confidence: 0.99,
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const modResult = await moderateChatMessage('What a shot!', {
      matchId: 'demo',
      apiKey: 'test-key',
      fetchImpl: moderationOk as unknown as typeof fetch,
    });
    expect(modResult.isAllowed).toBe(true);
    expect(moderationOk).toHaveBeenCalledTimes(1);

    // When Gemini moderation returns 429, secondary provider handles it if configured
    const primary429ThenSecondaryOk = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    isAllowed: false,
                    category: 'spam',
                    reason: 'Promotional spam link',
                    confidence: 0.95,
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const fallbackResult = await moderateChatMessage('Buy cheap followers', {
      matchId: 'demo',
      apiKey: 'test-key',
      fallbackUrl: 'https://secondary-moderation.example/v1/chat/completions',
      fallbackApiKey: 'sec-key',
      fetchImpl: primary429ThenSecondaryOk as unknown as typeof fetch,
    });
    expect(fallbackResult.isAllowed).toBe(false);
    expect(fallbackResult.category).toBe('spam');
    expect(primary429ThenSecondaryOk).toHaveBeenCalledTimes(2);
  });

  it('processes queued commentary deliveries sequentially and deduplicates by matchId:seq', async () => {
    vi.spyOn(aiCommentaryRepo, 'findAiCommentaryByBall').mockResolvedValue(
      null,
    );
    vi.spyOn(
      aiCommentaryRepo,
      'saveAiCommentaryIdempotent',
    ).mockImplementation(async (input) => ({
      inserted: true,
      record: {
        id: `ai-${input.ballSeq}`,
        matchId: input.matchId,
        ballSeq: input.ballSeq,
        commentary: input.commentary,
        createdAt: new Date().toISOString(),
      },
    }));

    const okFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({ commentary: 'Great boundary!' }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const queued1 = enqueueBallCommentary(makeSampleDelivery(1), {
      apiKey: 'test-key',
      fetchImpl: okFetch as unknown as typeof fetch,
    });
    const dup1 = enqueueBallCommentary(makeSampleDelivery(1), {
      apiKey: 'test-key',
      fetchImpl: okFetch as unknown as typeof fetch,
    });
    const queued2 = enqueueBallCommentary(makeSampleDelivery(2), {
      apiKey: 'test-key',
      fetchImpl: okFetch as unknown as typeof fetch,
    });

    expect(queued1).toBe(true);
    expect(dup1).toBe(false);
    expect(queued2).toBe(true);

    await vi.waitFor(() => {
      expect(okFetch).toHaveBeenCalledTimes(2);
    });
  });

  it('recovers missing persisted ball commentary after restart or cooldown expiry', async () => {
    vi.spyOn(
      aiCommentaryRepo,
      'findMissingCommentaryDeliveries',
    ).mockResolvedValueOnce([makeSampleDelivery(10), makeSampleDelivery(11)]);
    vi.spyOn(aiCommentaryRepo, 'findAiCommentaryByBall').mockResolvedValue(
      null,
    );
    vi.spyOn(
      aiCommentaryRepo,
      'saveAiCommentaryIdempotent',
    ).mockImplementation(async (input) => ({
      inserted: true,
      record: {
        id: `ai-${input.ballSeq}`,
        matchId: input.matchId,
        ballSeq: input.ballSeq,
        commentary: input.commentary,
        createdAt: new Date().toISOString(),
      },
    }));

    const okFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({ commentary: 'Recovered commentary!' }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const enqueued = await recoverMissingBallCommentary('demo', {
      apiKey: 'test-key',
      fetchImpl: okFetch as unknown as typeof fetch,
    });
    expect(enqueued).toBe(2);

    await vi.waitFor(() => {
      expect(okFetch).toHaveBeenCalledTimes(2);
    });
  });

  it('exposes non-sensitive moderation provider diagnostics', () => {
    const diag = getModerationProviderDiagnostics();
    expect(diag).toMatchObject({
      primaryConfigured: expect.any(Boolean),
      secondaryConfigured: expect.any(Boolean),
      primaryCooldownActive: false,
    });
  });

  it('supports OpenAI /v1/moderations (omni-moderation-latest) as secondary provider', async () => {
    const openAiModFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'modr-1',
            model: 'omni-moderation-latest',
            results: [
              {
                flagged: true,
                categories: { harassment: true, hate: false },
                category_scores: { harassment: 0.94, hate: 0.01 },
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const res = await moderateChatMessage('Stop harassing players!', {
      matchId: 'demo',
      apiKey: 'test-key',
      fallbackUrl: 'https://api.openai.com/v1/moderations',
      fallbackApiKey: 'oa-test-key',
      fetchImpl: openAiModFetch as unknown as typeof fetch,
    });

    expect(res.isAllowed).toBe(false);
    expect(res.category).toBe('harassment');
    expect(res.confidence).toBeCloseTo(0.94, 2);

    const [, init] = openAiModFetch.mock.calls[1] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      model: 'omni-moderation-latest',
      input: 'Stop harassing players!',
    });
  });
});
