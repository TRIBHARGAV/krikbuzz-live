import type { AiCommentaryRecord } from '@krikbuzz/shared';
import { z } from 'zod';
import { env } from '../config/env';
import { logger } from '../config/logger';
import {
  findAiCommentaryByBall,
  findMissingCommentaryDeliveries,
  saveAiCommentaryIdempotent,
} from '../repositories/aiCommentary.repository';
import type { PersistDeliveryResult } from '../services/deliveryPersistence.service';
import {
  buildGeminiGenerateContentUrl,
  DEFAULT_GEMINI_MODEL,
  isGeminiInCooldown,
  normalizeGeminiModel,
  recordGeminiCooldown,
} from './geminiClient';

const commentaryResponseSchema = z.object({
  commentary: z.string().trim().min(1).max(280),
});

let commentaryRequestInFlight = false;

export interface GenerateCommentaryOptions {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
  minIntervalMs?: number;
}

const MAX_COMMENTARY_QUEUE_SIZE = 50;
const commentaryQueue: Array<{
  key: string;
  result: PersistDeliveryResult;
  options: GenerateCommentaryOptions;
}> = [];
const queuedKeys = new Set<string>();
let queueWorkerActive = false;

export function resetCommentaryThrottle(): void {
  commentaryQueue.length = 0;
  queuedKeys.clear();
  queueWorkerActive = false;
  commentaryRequestInFlight = false;
}

let retryWorkerTimer: NodeJS.Timeout | null = null;
let retrySweepInFlight = false;

/**
 * Queries PostgreSQL for persisted deliveries in the active cycle missing an `ai_commentary`
 * row and enqueues them for sequential generation without blocking live scoring or WS.
 */
export async function recoverMissingBallCommentary(
  matchId = 'demo',
  options: GenerateCommentaryOptions & { limit?: number } = {},
): Promise<number> {
  if (
    retrySweepInFlight ||
    isGeminiInCooldown('commentary') ||
    !(options.apiKey ?? env.GEMINI_API_KEY)?.trim()
  ) {
    return 0;
  }

  retrySweepInFlight = true;
  try {
    const missing = await findMissingCommentaryDeliveries(
      matchId,
      options.limit ?? 5,
    );
    let enqueued = 0;
    for (const delivery of missing) {
      if (enqueueBallCommentary(delivery, options)) {
        enqueued += 1;
      }
    }
    return enqueued;
  } catch (err) {
    logger.warn(
      {
        matchId,
        err: err instanceof Error ? err.message : String(err),
      },
      'Non-fatal error during missing AI commentary recovery sweep',
    );
    return 0;
  } finally {
    retrySweepInFlight = false;
  }
}

export function startCommentaryRetryWorker(
  matchId = 'demo',
  intervalMs = 15_000,
): void {
  if (retryWorkerTimer) {
    return;
  }
  retryWorkerTimer = setInterval(() => {
    void recoverMissingBallCommentary(matchId);
  }, intervalMs);
  retryWorkerTimer.unref();
}

export function stopCommentaryRetryWorker(): void {
  if (retryWorkerTimer) {
    clearInterval(retryWorkerTimer);
    retryWorkerTimer = null;
  }
}

async function processCommentaryQueue(): Promise<void> {
  if (queueWorkerActive) {
    return;
  }
  queueWorkerActive = true;
  try {
    while (commentaryQueue.length > 0) {
      const item = commentaryQueue.shift();
      if (!item) {
        continue;
      }
      try {
        await generateAndPersistBallCommentary(item.result, item.options);
      } finally {
        queuedKeys.delete(item.key);
      }
    }
  } finally {
    queueWorkerActive = false;
  }
}

/**
 * Enqueues a committed delivery for asynchronous sequential commentary generation
 * without blocking live ball persistence or WebSocket delivery.
 */
export function enqueueBallCommentary(
  result: PersistDeliveryResult,
  options: GenerateCommentaryOptions = {},
): boolean {
  const key = `${result.ball.matchId}:${result.ball.seq}`;
  if (queuedKeys.has(key)) {
    return false;
  }
  if (commentaryQueue.length >= MAX_COMMENTARY_QUEUE_SIZE) {
    const dropped = commentaryQueue.shift();
    if (dropped) {
      queuedKeys.delete(dropped.key);
    }
  }
  queuedKeys.add(key);
  commentaryQueue.push({ key, result, options });
  void processCommentaryQueue();
  return true;
}

export type CommentaryGeneratedListener = (record: AiCommentaryRecord) => void;

let onCommentaryGeneratedListener: CommentaryGeneratedListener | null = null;

export function setOnCommentaryGeneratedListener(
  listener: CommentaryGeneratedListener | null,
): void {
  onCommentaryGeneratedListener = listener;
}

const COMMENTARY_SYSTEM_INSTRUCTION = `You are a live cricket broadcast commentator.
Generate exactly ONE crisp, engaging sentence of ball-by-ball commentary using ONLY the provided delivery and innings facts.
STRICT RULES:
- Never invent player career stats, match records, weather, or events not present in the JSON payload.
- Keep it under 220 characters.
- Return ONLY JSON matching: { "commentary": string }`;

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
}

async function callGeminiForCommentary(
  result: PersistDeliveryResult,
  options: GenerateCommentaryOptions,
): Promise<{ commentary: string | null; retryable: boolean }> {
  const apiKey = options.apiKey ?? env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim().length === 0) {
    return { commentary: null, retryable: false };
  }

  if (isGeminiInCooldown('commentary')) {
    return { commentary: null, retryable: false };
  }

  const model = normalizeGeminiModel(
    options.model ?? env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL,
  );
  const timeoutMs = options.timeoutMs ?? env.GEMINI_MODERATION_TIMEOUT_MS;
  const fetchFn = options.fetchImpl ?? fetch;

  const endpoint = buildGeminiGenerateContentUrl(model);

  const ballContext = {
    seq: result.ball.seq,
    overNumber: result.ball.overNumber,
    ballNumber: result.ball.ballNumber,
    striker: result.ball.striker,
    nonStriker: result.ball.nonStriker,
    bowler: result.ball.bowler,
    runsOffBat: result.ball.runsOffBat,
    extras: result.ball.extras,
    extraType: result.ball.extraType,
    totalRuns: result.ball.totalRuns,
    isLegalDelivery: result.ball.isLegalDelivery,
    wicket: result.ball.wicket,
    wicketType: result.ball.wicketType,
    dismissedPlayer: result.ball.dismissedPlayer,
    inningsScore: {
      totalRuns: result.innings.totalRuns,
      wickets: result.innings.wickets,
      overs: result.innings.overs,
      currentRunRate: result.innings.currentRunRate,
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: COMMENTARY_SYSTEM_INSTRUCTION }],
        },
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Generate one-line commentary for this delivery:\n${JSON.stringify(ballContext)}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.3,
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              commentary: { type: 'STRING' },
            },
            required: ['commentary'],
          },
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      if (response.status === 429 || response.status === 404) {
        recordGeminiCooldown(response.status, 'commentary');
        return { commentary: null, retryable: false };
      }

      logger.warn(
        {
          matchId: result.ball.matchId,
          ballSeq: result.ball.seq,
          status: response.status,
        },
        'Gemini commentary API returned non-OK status',
      );
      return { commentary: null, retryable: response.status >= 500 };
    }

    const payload = (await response.json()) as GeminiGenerateContentResponse;
    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return { commentary: null, retryable: false };
    }

    const parsed = commentaryResponseSchema.safeParse(JSON.parse(rawText));
    return {
      commentary: parsed.success ? parsed.data.commentary : null,
      retryable: false,
    };
  } catch (err) {
    logger.warn(
      {
        matchId: result.ball.matchId,
        ballSeq: result.ball.seq,
        err: err instanceof Error ? err.name : 'unknown_error',
      },
      'Gemini commentary request failed',
    );
    return { commentary: null, retryable: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generates, persists idempotently, and broadcasts one line of AI commentary for
 * a committed ball delivery. Never throws or blocks live ball broadcasting.
 */
export async function generateAndPersistBallCommentary(
  result: PersistDeliveryResult,
  options: GenerateCommentaryOptions = {},
): Promise<AiCommentaryRecord | null> {
  if (commentaryRequestInFlight || isGeminiInCooldown('commentary')) {
    return null;
  }

  commentaryRequestInFlight = true;
  try {
    const existing = await findAiCommentaryByBall(
      result.ball.matchId,
      result.ball.seq,
    );
    if (existing) {
      return existing;
    }

    const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 2, 3));
    let commentaryText: string | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const outcome = await callGeminiForCommentary(result, options);
      if (outcome.commentary) {
        commentaryText = outcome.commentary;
        break;
      }
      if (!outcome.retryable) {
        break;
      }
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 150 * 2 ** (attempt - 1)));
      }
    }

    if (!commentaryText) {
      return null;
    }

    const saved = await saveAiCommentaryIdempotent({
      matchId: result.ball.matchId,
      ballSeq: result.ball.seq,
      commentary: commentaryText,
    });

    if (saved.inserted && onCommentaryGeneratedListener) {
      try {
        onCommentaryGeneratedListener(saved.record);
      } catch (listenerErr) {
        logger.warn(
          {
            matchId: result.ball.matchId,
            ballSeq: result.ball.seq,
            err:
              listenerErr instanceof Error
                ? listenerErr.message
                : String(listenerErr),
          },
          'Non-fatal error in AI commentary listener',
        );
      }
    }

    return saved.record;
  } catch (err) {
    logger.warn(
      {
        matchId: result.ball.matchId,
        ballSeq: result.ball.seq,
        err: err instanceof Error ? err.message : String(err),
      },
      'Non-fatal error in async AI ball commentary pipeline',
    );
    return null;
  } finally {
    commentaryRequestInFlight = false;
  }
}
