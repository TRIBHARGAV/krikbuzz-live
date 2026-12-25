import { z } from 'zod';

export const matchBallsQuerySchema = z.object({
  since: z.preprocess(
    (value) => (value === undefined || value === '' ? '0' : value),
    z
      .string()
      .regex(/^\d+$/, 'Query parameter "since" must be a non-negative integer')
      .transform(Number)
      .refine((n) => Number.isSafeInteger(n) && n >= 0, {
        message: 'Query parameter "since" must be a non-negative integer',
      }),
  ),
  limit: z.preprocess(
    (value) => (value === undefined || value === '' ? '200' : value),
    z
      .string()
      .regex(/^\d+$/, 'Query parameter "limit" must be a positive integer')
      .transform(Number)
      .refine((n) => Number.isSafeInteger(n) && n >= 1 && n <= 500, {
        message: 'Query parameter "limit" must be between 1 and 500',
      }),
  ),
});

export type MatchBallsQuery = z.infer<typeof matchBallsQuerySchema>;
