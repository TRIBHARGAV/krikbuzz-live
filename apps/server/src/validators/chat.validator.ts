import type { CreateChatMessageRequest } from '@krikbuzz/shared';
import { z } from 'zod';
import type { ChatMessagesCursor } from '../repositories/chat.repository';
import { AppError } from '../utils/AppError';

const matchIdSchema = z
  .string()
  .trim()
  .min(1, 'matchId is required')
  .max(120, 'matchId is too long');

const createChatMessageSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Chat message cannot be empty')
    .max(500, 'Chat message cannot exceed 500 characters'),
});

const listChatMessagesQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int('limit must be an integer')
    .min(1, 'limit must be at least 1')
    .max(100, 'limit must be at most 100')
    .default(30),
  before: z.string().trim().min(1).optional(),
});

const uuidSchema = z.string().uuid();
const isoDateSchema = z.string().datetime({ offset: true });

function formatZodIssues(err: z.ZodError): string {
  return err.issues
    .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
    .join('; ');
}

export function validateChatMatchId(matchId: unknown): string {
  const parsed = matchIdSchema.safeParse(matchId);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', formatZodIssues(parsed.error));
  }
  return parsed.data;
}

export function validateCreateChatMessageBody(
  body: unknown,
): CreateChatMessageRequest {
  const parsed = createChatMessageSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', formatZodIssues(parsed.error));
  }
  return parsed.data;
}

export function parseChatCursor(rawCursor: string): ChatMessagesCursor {
  const separatorIndex = rawCursor.lastIndexOf('|');
  if (separatorIndex <= 0) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'before cursor must be formatted as <ISO8601>|<UUID>',
    );
  }

  const createdAt = rawCursor.slice(0, separatorIndex);
  const id = rawCursor.slice(separatorIndex + 1);

  if (!isoDateSchema.safeParse(createdAt).success || !uuidSchema.safeParse(id).success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'before cursor must contain a valid ISO timestamp and UUID',
    );
  }

  return { createdAt, id };
}

export function validateListChatMessagesQuery(query: unknown): {
  limit: number;
  before?: ChatMessagesCursor;
} {
  const parsed = listChatMessagesQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', formatZodIssues(parsed.error));
  }

  return {
    limit: parsed.data.limit,
    ...(parsed.data.before ? { before: parseChatCursor(parsed.data.before) } : {}),
  };
}
