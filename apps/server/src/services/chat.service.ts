import type {
  ChatMessageRecord,
  ChatMessagesPageResponse,
  ChatStatsResponse,
} from '@krikbuzz/shared';
import { moderateChatMessage } from '../ai/moderation.service';
import { logger } from '../config/logger';
import {
  findApprovedChatMessagesByMatch,
  getChatStatsByMatch,
  saveChatMessageWithUser,
  type ChatMessagesCursor,
} from '../repositories/chat.repository';
import { findMatchById } from '../repositories/matches.repository';
import { findUserById } from '../repositories/users.repository';
import { AppError } from '../utils/AppError';

export interface CreateChatMessageInput {
  matchId: string;
  userId: string;
  text: string;
}

export type ChatMessageListener = (message: ChatMessageRecord) => void;

let onChatMessageListener: ChatMessageListener | null = null;

/**
 * Registers a post-persistence listener invoked when an approved chat message
 * is saved to PostgreSQL.
 */
export function setOnChatMessageListener(
  listener: ChatMessageListener | null,
): void {
  onChatMessageListener = listener;
}

/**
 * Moderates and persists a validated chat message for an existing match and
 * authenticated user. Fails closed (503) if moderation is unavailable and
 * rejects disallowed messages with HTTP 422 without exposing them publicly.
 */
export async function postMatchChatMessage(
  input: CreateChatMessageInput,
): Promise<ChatMessageRecord> {
  const match = await findMatchById(input.matchId);
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${input.matchId}' not found`);
  }

  const user = await findUserById(input.userId);
  if (!user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authenticated user account not found');
  }

  const moderation = await moderateChatMessage(input.text, {
    matchId: input.matchId,
  });

  if (!moderation.isAllowed) {
    await saveChatMessageWithUser({
      matchId: input.matchId,
      userId: input.userId,
      text: input.text,
      moderationStatus: 'blocked',
      moderationCategory: moderation.category,
      moderationReason: moderation.reason,
    });

    throw new AppError(
      422,
      'CHAT_MESSAGE_REJECTED',
      'Your message was rejected by content moderation. Please keep chat respectful and on-topic.',
    );
  }

  const saved = await saveChatMessageWithUser({
    matchId: input.matchId,
    userId: input.userId,
    text: input.text,
    moderationStatus: 'approved',
    moderationCategory: null,
    moderationReason: null,
  });

  if (onChatMessageListener) {
    try {
      onChatMessageListener(saved);
    } catch (err) {
      logger.warn(
        {
          matchId: input.matchId,
          err: err instanceof Error ? err.message : String(err),
        },
        'Non-fatal error in post-persistence chat message listener',
      );
    }
  }

  return saved;
}

export async function listApprovedMatchChatMessages(
  matchId: string,
  options: { limit?: number; before?: ChatMessagesCursor } = {},
): Promise<ChatMessagesPageResponse> {
  const match = await findMatchById(matchId);
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
  }

  const limit = Math.max(1, Math.min(options.limit ?? 30, 100));
  const page = await findApprovedChatMessagesByMatch(matchId, {
    limit,
    before: options.before,
  });

  return {
    matchId,
    messages: page.messages,
    pagination: {
      limit,
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
    },
  };
}

export async function getMatchChatStats(
  matchId: string,
): Promise<ChatStatsResponse> {
  const match = await findMatchById(matchId);
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
  }

  const summary = await getChatStatsByMatch(matchId);
  return {
    matchId,
    ...summary,
  };
}
