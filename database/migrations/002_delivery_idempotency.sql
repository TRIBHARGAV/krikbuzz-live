-- Krikbuzz Live — Module 04 Stage 4.3: Delivery Idempotency Support
-- Additive migration preserving all 001_initial_schema.sql tables and constraints.
-- Adds nullable idempotency_key on balls with a partial unique index per match
-- so retried delivery submissions cannot create duplicate balls or double-count runs.

ALTER TABLE balls
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_balls_match_idempotency_key
  ON balls (match_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
