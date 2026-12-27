import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

/**
 * Resolve and load `.env` from the monorepo root (as well as cwd if run locally).
 * When npm workspaces run `@krikbuzz/server` from the repo root, `process.cwd()`
 * is `apps/server`, so loading the root `.env` explicitly ensures consistent config.
 */
function loadEnvironmentFiles(): void {
  const isTestEnv = process.env.NODE_ENV === 'test';
  const testCandidatePaths = isTestEnv
    ? [
        path.resolve(process.cwd(), '.env.test.local'),
        path.resolve(process.cwd(), '.env.test'),
        path.resolve(__dirname, '../../../../.env.test.local'),
        path.resolve(__dirname, '../../../../.env.test'),
      ]
    : [];
  const candidatePaths = [
    ...testCandidatePaths,
    path.resolve(process.cwd(), '.env.local'),
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../../../../.env.local'),
    path.resolve(__dirname, '../../../../.env'),
  ];

  for (const envPath of candidatePaths) {
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath });
    }
  }
}

loadEnvironmentFiles();

const emptyToUndefined = (value: unknown): unknown => {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
};

const optionalNonEmptyString = z.preprocess(
  emptyToUndefined,
  z.string().min(1).optional(),
);

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidPostgresUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:') &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

const optionalDatabaseUrl = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .refine(isValidPostgresUrl, {
      message:
        'DATABASE_URL must be a valid PostgreSQL connection string (postgres:// or postgresql://)',
    })
    .optional(),
);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    CLIENT_URL: z
      .string()
      .trim()
      .min(1)
      .default('http://localhost:3000')
      .superRefine((value, ctx) => {
        const origins = value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean);

        if (origins.length === 0) {
          ctx.addIssue({
            code: 'custom',
            message: 'CLIENT_URL must contain at least one valid origin URL',
          });
          return;
        }

        for (const origin of origins) {
          if (!isValidHttpUrl(origin)) {
            ctx.addIssue({
              code: 'custom',
              message: `Invalid origin URL in CLIENT_URL: "${origin}"`,
            });
          }
        }
      }),

    // Supabase PostgreSQL configuration (validated when provided; required explicitly by DB operations)
    DATABASE_URL: optionalDatabaseUrl,
    DATABASE_SSL: z.preprocess(
      emptyToUndefined,
      z.enum(['auto', 'true', 'false']).default('auto'),
    ),
    DB_POOL_MAX: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(50).default(10),
    ),

    // JWT authentication configuration (mandatory in production; required by auth operations)
    JWT_SECRET: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .min(16, 'JWT_SECRET must be at least 16 characters long')
        .optional(),
    ),
    JWT_EXPIRES_IN: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .trim()
        .regex(
          /^\d+[smhd]?$/,
          'JWT_EXPIRES_IN must be a duration string such as 15m, 1h, 7d, or seconds',
        )
        .default('7d'),
    ),

    // Simulator configuration (disabled by default; never auto-starts unless explicitly 'true')
    SIMULATOR_AUTO_START: z.preprocess(
      emptyToUndefined,
      z.enum(['true', 'false']).default('false'),
    ),
    SIMULATOR_INTERVAL_MS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(100).max(60_000).default(3000),
    ),
    SIMULATOR_MAX_OVERS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(50).default(20),
    ),

    // Future integration variables remain optional until their modules are implemented.
    REDIS_URL: optionalNonEmptyString,
    GEMINI_API_KEY: optionalNonEmptyString,
    GEMINI_MODEL: optionalNonEmptyString,
    GEMINI_MODERATION_TIMEOUT_MS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(500).max(30_000).default(5000),
    ),
    MODERATION_FALLBACK_URL: optionalNonEmptyString,
    MODERATION_FALLBACK_API_KEY: optionalNonEmptyString,
    MODERATION_FALLBACK_MODEL: optionalNonEmptyString,
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      if (!data.JWT_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_SECRET'],
          message: 'JWT_SECRET is required in production',
        });
      } else if (data.JWT_SECRET.length < 32) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_SECRET'],
          message: 'JWT_SECRET must be at least 32 characters in production',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(rawEnv: NodeJS.ProcessEnv): Env {
  const effectiveEnv: NodeJS.ProcessEnv =
    rawEnv.NODE_ENV === 'test' &&
    typeof rawEnv.TEST_DATABASE_URL === 'string' &&
    rawEnv.TEST_DATABASE_URL.trim() !== ''
      ? { ...rawEnv, DATABASE_URL: rawEnv.TEST_DATABASE_URL }
      : rawEnv;

  const result = envSchema.safeParse(effectiveEnv);
  if (!result.success) {
    const formattedIssues = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Environment validation failed: ${formattedIssues}`);
  }
  return result.data;
}

export const env: Env = parseEnv(process.env);

export const allowedOrigins: string[] = env.CLIENT_URL.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
