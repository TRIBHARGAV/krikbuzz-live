-- Krikbuzz Live — Module 06 Stage 6.1: Prediction Scoring Status & Over Index

ALTER TABLE predictions
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'scored')),
  ADD COLUMN IF NOT EXISTS scored_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_predictions_match_over_status
  ON predictions (match_id, innings_number, over_number, status);

CREATE INDEX IF NOT EXISTS idx_balls_innings_over
  ON balls (innings_id, over_number);
