-- Krikbuzz Live — Module 07 Stage 7.1: Chat Moderation Metadata & Cursor Indexes

ALTER TABLE chat_messages
  ADD COLUMN IF NOT EXISTS moderation_category TEXT,
  ADD COLUMN IF NOT EXISTS moderation_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_chat_messages_match_approved_created
  ON chat_messages (match_id, created_at DESC, id DESC)
  WHERE moderation_status = 'approved';

CREATE INDEX IF NOT EXISTS idx_chat_messages_match_status
  ON chat_messages (match_id, moderation_status);
