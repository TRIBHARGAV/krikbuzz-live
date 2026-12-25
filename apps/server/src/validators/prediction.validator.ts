import type { PredictionBucket, SubmitPredictionRequest } from '@krikbuzz/shared';
import { z } from 'zod';
import { AppError } from '../utils/AppError';

const predictionBucketSchema = z.enum(['0-5', '6-10', '11+'] satisfies [
  PredictionBucket,
  ...PredictionBucket[],
]);

const positiveIntSchema = z.coerce
  .number()
  .int('Must be an integer')
  .min(1, 'Must be at least 1')
  .max(100, 'Must be at most 100');

const inningsNumberSchema = z.coerce
  .number()
  .int('inningsNumber must be an integer')
  .refine((n) => n === 1 || n === 2, 'inningsNumber must be 1 or 2');

const submitPredictionSchema = z.object({
  matchId: z
    .string()
    .trim()
    .min(1, 'matchId is required')
    .max(120, 'matchId is too long'),
  inningsNumber: inningsNumberSchema,
  overNumber: positiveIntSchema,
  bucket: predictionBucketSchema,
});

const matchIdParamSchema = z
  .string()
  .trim()
  .min(1, 'matchId is required')
  .max(120, 'matchId is too long');

const overParamsSchema = z.object({
  matchId: matchIdParamSchema,
  inningsNumber: inningsNumberSchema,
  overNumber: positiveIntSchema,
});

const statsQuerySchema = z.object({
  inningsNumber: inningsNumberSchema.optional(),
  overNumber: positiveIntSchema.optional(),
});

const scoreOverBodySchema = z.object({
  inningsNumber: inningsNumberSchema,
  overNumber: positiveIntSchema,
});

const leaderboardQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int('limit must be an integer')
    .min(1, 'limit must be at least 1')
    .max(100, 'limit must be at most 100')
    .default(50),
  offset: z.coerce
    .number()
    .int('offset must be an integer')
    .min(0, 'offset must be at least 0')
    .default(0),
});

function formatZodIssues(err: z.ZodError): string {
  return err.issues
    .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
    .join('; ');
}

export function validateSubmitPredictionBody(
  body: unknown,
): SubmitPredictionRequest {
  const parsed = submitPredictionSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', formatZodIssues(parsed.error));
  }
  return parsed.data;
}

export function validateMatchIdParam(matchId: unknown): string {
  const parsed = matchIdParamSchema.safeParse(matchId);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', formatZodIssues(parsed.error));
  }
  return parsed.data;
}

export function validateOverParams(params: unknown): {
  matchId: string;
  inningsNumber: number;
  overNumber: number;
} {
  const parsed = overParamsSchema.safeParse(params);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', formatZodIssues(parsed.error));
  }
  return parsed.data;
}

export function validateStatsQuery(query: unknown): {
  inningsNumber?: number;
  overNumber?: number;
} {
  const parsed = statsQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', formatZodIssues(parsed.error));
  }
  return parsed.data;
}

export function validateScoreOverBody(body: unknown): {
  inningsNumber: number;
  overNumber: number;
} {
  const parsed = scoreOverBodySchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', formatZodIssues(parsed.error));
  }
  return parsed.data;
}

export function validateLeaderboardQuery(query: unknown): {
  limit: number;
  offset: number;
} {
  const parsed = leaderboardQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', formatZodIssues(parsed.error));
  }
  return parsed.data;
}
