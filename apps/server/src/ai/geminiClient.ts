import { logger } from '../config/logger';

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

const COOLDOWN_429_MS = 60_000;
const COOLDOWN_404_MS = 300_000;

let cooldownUntilMs = 0;
let cooldownReason: 'quota_exhausted' | 'model_not_found' | null = null;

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
 * Returns true while the shared Gemini circuit-breaker cooldown is active.
 */
export function isGeminiInCooldown(now = Date.now()): boolean {
  if (cooldownUntilMs <= now) {
    cooldownUntilMs = 0;
    cooldownReason = null;
    return false;
  }
  return true;
}

export function getGeminiCooldownState(now = Date.now()): {
  active: boolean;
  remainingMs: number;
  reason: 'quota_exhausted' | 'model_not_found' | null;
} {
  if (!isGeminiInCooldown(now)) {
    return { active: false, remainingMs: 0, reason: null };
  }
  return {
    active: true,
    remainingMs: Math.max(0, cooldownUntilMs - now),
    reason: cooldownReason,
  };
}

/**
 * Activates a temporary cooldown when Gemini returns HTTP 429 (quota) or 404 (bad model/endpoint)
 * so background commentary and repeated requests do not hammer a failing upstream API.
 */
export function recordGeminiCooldown(status: number, now = Date.now()): void {
  if (status === 429) {
    cooldownUntilMs = Math.max(cooldownUntilMs, now + COOLDOWN_429_MS);
    cooldownReason = 'quota_exhausted';
    logger.warn(
      { status, cooldownMs: COOLDOWN_429_MS },
      'Gemini quota exhausted (429); entering temporary AI cooldown',
    );
  } else if (status === 404) {
    cooldownUntilMs = Math.max(cooldownUntilMs, now + COOLDOWN_404_MS);
    cooldownReason = 'model_not_found';
    logger.warn(
      { status, cooldownMs: COOLDOWN_404_MS },
      'Gemini model/endpoint returned 404; entering AI cooldown',
    );
  }
}

/**
 * Clears the in-memory Gemini cooldown (intended for deterministic unit tests).
 */
export function resetGeminiCooldown(): void {
  cooldownUntilMs = 0;
  cooldownReason = null;
}
