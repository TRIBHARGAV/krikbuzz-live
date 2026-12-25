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

export interface SaveChatMessageInput {
  matchId: string;
  userId: string;
  text: string;
  moderationStatus?: ModerationStatus;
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
