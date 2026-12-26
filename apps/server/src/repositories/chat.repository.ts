import type {
  ChatMessageRecord,
  ModerationStatus,
  UserRole,
} from '@krikbuzz/shared';
import { getDbPool, type Queryable } from '../db/client';
import { mapPostgresError } from '../db/errors';

interface ChatMessageRow {
  id: string;
  match_id: string;
  user_id: string;
  user_name?: string;
  user_role?: UserRole;
  text: string;
  moderation_status: ModerationStatus;
  created_at: Date | string;
}

interface ChatStatsRow {
  approved_count: number;
  total_count: number;
  unique_participants: number;
}

export interface SaveChatMessageInput {
  matchId: string;
  userId: string;
  text: string;
  moderationStatus?: ModerationStatus;
  moderationCategory?: string | null;
  moderationReason?: string | null;
}

export interface ChatMessagesCursor {
  createdAt: string;
  id: string;
}

export interface ApprovedChatPageResult {
  messages: ChatMessageRecord[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ChatStatsSummary {
  approvedCount: number;
  totalCount: number;
  uniqueParticipants: number;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapChatMessage(row: ChatMessageRow): ChatMessageRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    ...(row.user_name ? { userName: row.user_name } : {}),
    ...(row.user_role ? { userRole: row.user_role } : {}),
    text: row.text,
    moderationStatus: row.moderation_status,
    createdAt: toIsoString(row.created_at),
  };
}

export function encodeChatCursor(createdAt: string, id: string): string {
  return `${createdAt}|${id}`;
}

export async function saveChatMessage(
  input: SaveChatMessageInput,
  db: Queryable = getDbPool(),
): Promise<ChatMessageRecord> {
  try {
    const result = await db.query<ChatMessageRow>(
      `INSERT INTO chat_messages (match_id, user_id, text, moderation_status)
       VALUES ($1, $2, $3, $4)
       RETURNING id, match_id, user_id, text, moderation_status, created_at`,
      [
        input.matchId,
        input.userId,
        input.text.trim(),
        input.moderationStatus ?? 'pending',
      ],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('Failed to save chat message');
    }
    return mapChatMessage(row);
  } catch (err) {
    return mapPostgresError(err);
  }
}

export async function saveChatMessageWithUser(
  input: SaveChatMessageInput,
  db: Queryable = getDbPool(),
): Promise<ChatMessageRecord> {
  try {
    const result = await db.query<ChatMessageRow>(
      `WITH inserted AS (
         INSERT INTO chat_messages (
           match_id, user_id, text, moderation_status,
           moderation_category, moderation_reason
         )
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, match_id, user_id, text, moderation_status, created_at
       )
       SELECT i.id, i.match_id, i.user_id,
              u.name AS user_name, u.role AS user_role,
              i.text, i.moderation_status, i.created_at
       FROM inserted i
       INNER JOIN users u ON u.id = i.user_id`,
      [
        input.matchId,
        input.userId,
        input.text.trim(),
        input.moderationStatus ?? 'pending',
        input.moderationCategory ?? null,
        input.moderationReason ?? null,
      ],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('Failed to save chat message');
    }
    return mapChatMessage(row);
  } catch (err) {
    return mapPostgresError(err);
  }
}

export async function findChatMessagesByMatch(
  matchId: string,
  limit = 50,
  db: Queryable = getDbPool(),
): Promise<ChatMessageRecord[]> {
  const safeLimit = Math.max(1, Math.min(limit, 200));
  const result = await db.query<ChatMessageRow>(
    `SELECT cm.id, cm.match_id, cm.user_id,
            u.name AS user_name, u.role AS user_role,
            cm.text, cm.moderation_status, cm.created_at
     FROM chat_messages cm
     INNER JOIN users u ON u.id = cm.user_id
     WHERE cm.match_id = $1
     ORDER BY cm.created_at DESC
     LIMIT $2`,
    [matchId, safeLimit],
  );
  return result.rows.map(mapChatMessage);
}

/**
 * Retrieves publicly visible (`moderation_status = 'approved'`) chat messages
 * for a match using keyset cursor pagination `(created_at, id) < (cursor.createdAt, cursor.id)`.
 */
export async function findApprovedChatMessagesByMatch(
  matchId: string,
  options: { limit?: number; before?: ChatMessagesCursor } = {},
  db: Queryable = getDbPool(),
): Promise<ApprovedChatPageResult> {
  const safeLimit = Math.max(1, Math.min(options.limit ?? 30, 100));
  const fetchLimit = safeLimit + 1;

  const params: Array<string | number> = [matchId];
  let cursorClause = '';
  if (options.before) {
    params.push(options.before.createdAt, options.before.id);
    cursorClause = `AND (cm.created_at, cm.id) < ($2::timestamptz, $3::uuid)`;
  }
  params.push(fetchLimit);
  const limitParamIdx = params.length;

  const result = await db.query<ChatMessageRow>(
    `SELECT cm.id, cm.match_id, cm.user_id,
            u.name AS user_name, u.role AS user_role,
            cm.text, cm.moderation_status, cm.created_at
     FROM chat_messages cm
     INNER JOIN users u ON u.id = cm.user_id
     WHERE cm.match_id = $1
       AND cm.moderation_status = 'approved'
       ${cursorClause}
     ORDER BY cm.created_at DESC, cm.id DESC
     LIMIT $${limitParamIdx}`,
    params,
  );

  const hasMore = result.rows.length > safeLimit;
  const pageRows = hasMore ? result.rows.slice(0, safeLimit) : result.rows;
  const messages = pageRows.map(mapChatMessage);
  const last = messages[messages.length - 1];
  const nextCursor =
    hasMore && last ? encodeChatCursor(last.createdAt, last.id) : null;

  return {
    messages,
    nextCursor,
    hasMore,
  };
}

export async function getChatStatsByMatch(
  matchId: string,
  db: Queryable = getDbPool(),
): Promise<ChatStatsSummary> {
  const result = await db.query<ChatStatsRow>(
    `SELECT COUNT(*) FILTER (WHERE moderation_status = 'approved')::int AS approved_count,
            COUNT(*)::int AS total_count,
            COUNT(DISTINCT user_id) FILTER (WHERE moderation_status = 'approved')::int AS unique_participants
     FROM chat_messages
     WHERE match_id = $1`,
    [matchId],
  );
  const row = result.rows[0];
  return {
    approvedCount: row?.approved_count ?? 0,
    totalCount: row?.total_count ?? 0,
    uniqueParticipants: row?.unique_participants ?? 0,
  };
}
