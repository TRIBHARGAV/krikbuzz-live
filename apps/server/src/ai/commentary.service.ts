import type { AiCommentaryRecord } from '@krikbuzz/shared';
import { z } from 'zod';
import { env } from '../config/env';
import { logger } from '../config/logger';
import {
  findAiCommentaryByBall,
  saveAiCommentaryIdempotent,
} from '../repositories/aiCommentary.repository';
import type { PersistDeliveryResult } from '../services/deliveryPersistence.service';

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

const commentaryResponseSchema = z.object({
  commentary: z.string().trim().min(1).max(280),
});

export interface GenerateCommentaryOptions {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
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
): Promise<string | null> {
  const apiKey = options.apiKey ?? env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim().length === 0) {
    return null;
  }

  const model = options.model ?? env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;
  const timeoutMs = options.timeoutMs ?? env.GEMINI_MODERATION_TIMEOUT_MS;
  const fetchFn = options.fetchImpl ?? fetch;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent`;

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
      logger.warn(
        {
          matchId: result.ball.matchId,
          ballSeq: result.ball.seq,
          status: response.status,
        },
        'Gemini commentary API returned non-OK status',
      );
      return null;
    }

    const payload = (await response.json()) as GeminiGenerateContentResponse;
    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return null;
    }

    const parsed = commentaryResponseSchema.safeParse(JSON.parse(rawText));
    return parsed.success ? parsed.data.commentary : null;
  } catch (err) {
    logger.warn(
      {
        matchId: result.ball.matchId,
        ballSeq: result.ball.seq,
        err: err instanceof Error ? err.name : 'unknown_error',
      },
      'Gemini commentary request failed',
    );
    return null;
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
      commentaryText = await callGeminiForCommentary(result, options);
      if (commentaryText) {
        break;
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
  }
}
