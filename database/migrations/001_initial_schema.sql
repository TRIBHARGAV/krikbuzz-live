-- Krikbuzz Live — Module 02: Initial PostgreSQL Schema for Supabase
-- Safe to run inside a transaction via `npm run db:migrate` or Supabase SQL Editor.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Trigger helper to automatically maintain `updated_at` timestamps
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- A. users
-- ============================================================================
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- B. matches (demo match uses stable ID 'demo')
-- ============================================================================
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'live', 'innings_break', 'completed')),
  current_innings SMALLINT NOT NULL DEFAULT 1
    CHECK (current_innings IN (1, 2)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_matches_updated_at ON matches;
CREATE TRIGGER trg_matches_updated_at
  BEFORE UPDATE ON matches
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- C. players
-- ============================================================================
CREATE TABLE IF NOT EXISTS players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  team TEXT NOT NULL,
  role TEXT NOT NULL
    CHECK (role IN ('batter', 'bowler', 'all_rounder', 'wicket_keeper')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_players_name_team UNIQUE (name, team)
);

CREATE INDEX IF NOT EXISTS idx_players_team ON players (team);

-- ============================================================================
-- D. innings
-- ============================================================================
CREATE TABLE IF NOT EXISTS innings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  innings_number SMALLINT NOT NULL CHECK (innings_number IN (1, 2)),
  batting_team TEXT NOT NULL,
  bowling_team TEXT NOT NULL,
  total_runs INTEGER NOT NULL DEFAULT 0 CHECK (total_runs >= 0),
  wickets SMALLINT NOT NULL DEFAULT 0 CHECK (wickets >= 0 AND wickets <= 10),
  legal_balls INTEGER NOT NULL DEFAULT 0 CHECK (legal_balls >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_innings_match_number UNIQUE (match_id, innings_number)
);

CREATE INDEX IF NOT EXISTS idx_innings_match_id ON innings (match_id);

-- ============================================================================
-- E. balls (permanent monotonic ball-by-ball ledger)
-- ============================================================================
CREATE TABLE IF NOT EXISTS balls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  innings_id UUID NOT NULL REFERENCES innings (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK (seq > 0),
  over_number SMALLINT NOT NULL CHECK (over_number >= 0),
  ball_number SMALLINT NOT NULL CHECK (ball_number >= 0),
  striker TEXT NOT NULL,
  non_striker TEXT NOT NULL,
  bowler TEXT NOT NULL,
  runs_off_bat SMALLINT NOT NULL DEFAULT 0 CHECK (runs_off_bat >= 0),
  extras SMALLINT NOT NULL DEFAULT 0 CHECK (extras >= 0),
  extra_type TEXT CHECK (
    extra_type IS NULL OR extra_type IN ('wide', 'no_ball', 'bye', 'leg_bye')
  ),
  total_runs SMALLINT NOT NULL CHECK (total_runs = runs_off_bat + extras),
  is_legal_delivery BOOLEAN NOT NULL DEFAULT TRUE,
  wicket BOOLEAN NOT NULL DEFAULT FALSE,
  wicket_type TEXT CHECK (
    wicket_type IS NULL OR
    wicket_type IN ('bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket')
  ),
  dismissed_player TEXT,
  commentary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_balls_match_seq UNIQUE (match_id, seq),
  CONSTRAINT chk_balls_extra_legal CHECK (
    (extra_type IN ('wide', 'no_ball') AND is_legal_delivery = FALSE)
    OR (extra_type IS NULL OR extra_type IN ('bye', 'leg_bye'))
  ),
  CONSTRAINT chk_balls_wicket_details CHECK (
    (wicket = FALSE AND wicket_type IS NULL AND dismissed_player IS NULL)
    OR (wicket = TRUE)
  )
);

CREATE INDEX IF NOT EXISTS idx_balls_match_id ON balls (match_id);
CREATE INDEX IF NOT EXISTS idx_balls_innings_id ON balls (innings_id);
CREATE INDEX IF NOT EXISTS idx_balls_seq ON balls (seq);
CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq);

-- ============================================================================
-- F. predictions
-- ============================================================================
CREATE TABLE IF NOT EXISTS predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  innings_number SMALLINT NOT NULL CHECK (innings_number IN (1, 2)),
  over_number SMALLINT NOT NULL CHECK (over_number >= 1),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_predictions_user_over UNIQUE (
    match_id,
    user_id,
    innings_number,
    over_number
  )
);

CREATE INDEX IF NOT EXISTS idx_predictions_match_innings_over
  ON predictions (match_id, innings_number, over_number);
CREATE INDEX IF NOT EXISTS idx_predictions_match_user
  ON predictions (match_id, user_id);

-- ============================================================================
-- G. chat_messages
-- ============================================================================
CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (char_length(trim(text)) > 0 AND char_length(text) <= 500),
  moderation_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (moderation_status IN ('pending', 'approved', 'flagged', 'blocked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_match_created
  ON chat_messages (match_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_user_id
  ON chat_messages (user_id);

-- ============================================================================
-- H. ai_commentary
-- ============================================================================
CREATE TABLE IF NOT EXISTS ai_commentary (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  ball_seq INTEGER NOT NULL CHECK (ball_seq > 0),
  commentary TEXT NOT NULL CHECK (char_length(trim(commentary)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_ai_commentary_match_seq UNIQUE (match_id, ball_seq),
  CONSTRAINT fk_ai_commentary_ball
    FOREIGN KEY (match_id, ball_seq)
    REFERENCES balls (match_id, seq)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ai_commentary_match_seq
  ON ai_commentary (match_id, ball_seq);
