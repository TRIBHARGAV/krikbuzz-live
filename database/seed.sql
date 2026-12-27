-- Krikbuzz Live — Idempotent Demo Seed Data (Module 02)
-- Fictional demo teams and players only; initial scores start at 0 with status 'scheduled'.

INSERT INTO matches (id, title, status, current_innings)
VALUES (
  'demo',
  'Demo T20 Clash: Metro Strikers vs Coastal Titans (Demo)',
  'scheduled',
  1
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO innings (
  match_id,
  cycle_id,
  innings_number,
  batting_team,
  bowling_team,
  total_runs,
  wickets,
  legal_balls
)
VALUES
  ('demo', 1, 1, 'Metro Strikers', 'Coastal Titans', 0, 0, 0),
  ('demo', 1, 2, 'Coastal Titans', 'Metro Strikers', 0, 0, 0)
ON CONFLICT (match_id, cycle_id, innings_number) DO NOTHING;

INSERT INTO players (name, team, role)
VALUES
  ('Aarav Mehta (Demo)', 'Metro Strikers', 'batter'),
  ('Rohan Kulkarni (Demo)', 'Metro Strikers', 'wicket_keeper'),
  ('Kabir Nair (Demo)', 'Metro Strikers', 'all_rounder'),
  ('Siddharth Rao (Demo)', 'Metro Strikers', 'batter'),
  ('Devansh Verma (Demo)', 'Metro Strikers', 'bowler'),
  ('Ishaan Kapoor (Demo)', 'Metro Strikers', 'bowler'),
  ('Vikram Joshi (Demo)', 'Coastal Titans', 'batter'),
  ('Nikhil Menon (Demo)', 'Coastal Titans', 'wicket_keeper'),
  ('Arjun Deshmukh (Demo)', 'Coastal Titans', 'all_rounder'),
  ('Pranav Iyer (Demo)', 'Coastal Titans', 'batter'),
  ('Kunal Chatterjee (Demo)', 'Coastal Titans', 'bowler'),
  ('Tarun Shetty (Demo)', 'Coastal Titans', 'bowler')
ON CONFLICT (name, team) DO NOTHING;
