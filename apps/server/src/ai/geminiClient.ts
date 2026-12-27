import { logger } from '../config/logger';

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

export type GeminiBucket = 'default' | 'commentary' | 'moderation' | 'ask';

const COOLDOWN_429_MS = 60_000;
const COOLDOWN_404_MS = 300_000;

interface BucketCooldownState {
  untilMs: number;
  reason: 'quota_exhausted' | 'model_not_found' | null;
}

const cooldownByBucket = new Map<GeminiBucket, BucketCooldownState>();

/**
 * Strips whitespace and any accidental `models/` prefix from a configured Gemini model name.
 */
export function normalizeGeminiModel(rawModel?: string): string {
  const trimmed = rawModel?.trim() ?? '';
  const stripped = trimmed.replace(/^models\//i, '');
  return stripped.length > 0 ? stripped : DEFAULT_GEMINI_MODEL;
}

/**
 * Builds the Google Gemini v1beta generateContent endpoint URL for a normalized model.
 */
export function buildGeminiGenerateContentUrl(model: string): string {
  const normalized = normalizeGeminiModel(model);
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    normalized,
  )}:generateContent`;
}

/**
 * Returns true while the circuit-breaker cooldown for `bucket` is active.
 * Keeping separate buckets ensures background commentary 429s never lock out chat moderation.
 */
export function isGeminiInCooldown(
  bucket: GeminiBucket = 'default',
  now = Date.now(),
): boolean {
  const state = cooldownByBucket.get(bucket);
  if (!state || state.untilMs <= now) {
    cooldownByBucket.delete(bucket);
    return false;
  }
  return true;
}

export function getGeminiCooldownState(
  bucket: GeminiBucket = 'default',
  now = Date.now(),
): {
  active: boolean;
  remainingMs: number;
  reason: 'quota_exhausted' | 'model_not_found' | null;
} {
  const state = cooldownByBucket.get(bucket);
  if (!state || !isGeminiInCooldown(bucket, now)) {
    return { active: false, remainingMs: 0, reason: null };
  }
  return {
    active: true,
    remainingMs: Math.max(0, state.untilMs - now),
    reason: state.reason,
  };
}

/**
 * Activates a temporary cooldown for `bucket` when Gemini returns HTTP 429 or 404
 * so failing upstream calls do not amplify quota exhaustion.
 */
export function recordGeminiCooldown(
  status: number,
  bucket: GeminiBucket = 'default',
  now = Date.now(),
): void {
  const existing = cooldownByBucket.get(bucket);
  if (status === 429) {
    cooldownByBucket.set(bucket, {
      untilMs: Math.max(existing?.untilMs ?? 0, now + COOLDOWN_429_MS),
      reason: 'quota_exhausted',
    });
    logger.warn(
      { bucket, status, cooldownMs: COOLDOWN_429_MS },
      'Gemini quota exhausted (429); entering temporary bucket cooldown',
    );
  } else if (status === 404) {
    cooldownByBucket.set(bucket, {
      untilMs: Math.max(existing?.untilMs ?? 0, now + COOLDOWN_404_MS),
      reason: 'model_not_found',
    });
    logger.warn(
      { bucket, status, cooldownMs: COOLDOWN_404_MS },
      'Gemini model/endpoint returned 404; entering bucket cooldown',
    );
  }
}

/**
 * Clears in-memory Gemini cooldowns (intended for deterministic unit tests).
 */
export function resetGeminiCooldown(bucket?: GeminiBucket): void {
  if (bucket) {
    cooldownByBucket.delete(bucket);
    return;
  }
  cooldownByBucket.clear();
}
