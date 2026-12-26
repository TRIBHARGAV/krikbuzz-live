import type {
  ChatMessagesPageResponse,
  ChatStatsResponse,
  CreateChatMessageResponse,
} from '@krikbuzz/shared';
import type { Request, Response } from 'express';
import {
  getMatchChatStats,
  listApprovedMatchChatMessages,
  postMatchChatMessage,
} from '../services/chat.service';
import { AppError } from '../utils/AppError';
import {
  validateChatMatchId,
  validateCreateChatMessageBody,
  validateListChatMessagesQuery,
} from '../validators/chat.validator';

export async function postChatMessageController(
  req: Request,
  res: Response<CreateChatMessageResponse>,
): Promise<void> {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  }

  const matchId = validateChatMatchId(req.params.matchId);
  const { text } = validateCreateChatMessageBody(req.body);
  const message = await postMatchChatMessage({
    matchId,
    userId: req.user.id,
    text,
  });

  res.status(201).json({ message });
}

export async function listChatMessagesController(
  req: Request,
  res: Response<ChatMessagesPageResponse>,
): Promise<void> {
  const matchId = validateChatMatchId(req.params.matchId);
  const options = validateListChatMessagesQuery(req.query);
  const result = await listApprovedMatchChatMessages(matchId, options);
  res.status(200).json(result);
}

export async function getChatStatsController(
  req: Request,
  res: Response<ChatStatsResponse>,
): Promise<void> {
  const matchId = validateChatMatchId(req.params.matchId);
  const result = await getMatchChatStats(matchId);
  res.status(200).json(result);
}
