import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError } from '../utils/AppError';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  message?: string;
  keyGenerator?: (req: Request) => string;
}

function defaultIpKeyGenerator(req: Request): string {
  return `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
}

/**
 * Fixed-window rate limiter middleware returning HTTP 429 (`RATE_LIMIT_EXCEEDED`)
 * with `Retry-After` and `X-RateLimit-*` headers when `maxRequests` is exceeded.
 */
export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const buckets = new Map<string, RateLimitBucket>();
  const keyGenerator = options.keyGenerator ?? defaultIpKeyGenerator;
  const message =
    options.message ?? 'Too many requests. Please try again shortly.';

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, Math.max(options.windowMs, 60_000));
  cleanupTimer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = keyGenerator(req);
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      const resetAt = now + options.windowMs;
      buckets.set(key, { count: 1, resetAt });
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader(
        'X-RateLimit-Remaining',
        String(Math.max(0, options.maxRequests - 1)),
      );
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((existing.resetAt - now) / 1000),
      );
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      next(new AppError(429, 'RATE_LIMIT_EXCEEDED', message));
      return;
    }

    existing.count += 1;
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader(
      'X-RateLimit-Remaining',
      String(Math.max(0, options.maxRequests - existing.count)),
    );
    next();
  };
}

export const authLoginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 30,
  message: 'Too many login attempts. Please wait before trying again.',
});

export const authSignupRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
  message: 'Too many signup attempts. Please wait before trying again.',
});

export const predictionSubmitRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyGenerator: (req) =>
    req.user?.id ? `user:${req.user.id}` : defaultIpKeyGenerator(req),
  message: 'Too many prediction requests. Please slow down.',
});

export const chatSubmitRateLimiter = createRateLimiter({
  windowMs: 10 * 1000,
  maxRequests: 5,
  keyGenerator: (req) =>
    req.user?.id ? `user:${req.user.id}` : defaultIpKeyGenerator(req),
  message: 'Too many chat messages. Please slow down before sending another.',
});

export const askMatchRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 15,
  keyGenerator: (req) =>
    req.user?.id ? `user:${req.user.id}` : defaultIpKeyGenerator(req),
  message: 'Too many match questions. Please wait a moment before asking again.',
});
