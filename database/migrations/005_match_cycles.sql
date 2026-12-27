-- Krikbuzz Live — Module 09/Post-Deployment Fix: Match-Cycle Isolation
-- Safely isolates each continuous simulator cycle without deleting or rewriting
-- historical deliveries or innings records.
--
-- Note on existing pre-migration data:
-- Existing rows in `matches`, `innings`, and `balls` receive `cycle_id = 1`
-- (and `matches.current_cycle_id = 1`). Historical deliveries from prior cycles
-- that already shared `innings_id` cannot be retroactively separated and remain
-- preserved under `cycle_id = 1`, while every new cycle created after this
-- migration receives a unique `cycle_id` (2, 3, ...) and fresh `innings` rows.

ALTER TABLE matches
  ADD COLUMN IF NOT EXISTS current_cycle_id INTEGER NOT NULL DEFAULT 1
    CHECK (current_cycle_id > 0);

ALTER TABLE innings
  ADD COLUMN IF NOT EXISTS cycle_id INTEGER NOT NULL DEFAULT 1
    CHECK (cycle_id > 0);

ALTER TABLE balls
  ADD COLUMN IF NOT EXISTS cycle_id INTEGER NOT NULL DEFAULT 1
    CHECK (cycle_id > 0);

ALTER TABLE innings
  DROP CONSTRAINT IF EXISTS uq_innings_match_number;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_innings_match_cycle_number'
      AND conrelid = 'innings'::regclass
  ) THEN
    ALTER TABLE innings
      ADD CONSTRAINT uq_innings_match_cycle_number
      UNIQUE (match_id, cycle_id, innings_number);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_innings_match_cycle
  ON innings (match_id, cycle_id, innings_number);

CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_innings_seq
  ON balls (match_id, cycle_id, innings_id, seq);
