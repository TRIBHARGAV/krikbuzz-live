import type {
  BallRecord,
  InningsRecord,
  MatchRecord,
  PlayerRecord,
  PlayerRole,
} from '@krikbuzz/shared';
import { getDbPool, type Queryable } from '../db/client';
import { mapBall } from './balls.repository';
import { findMatchById } from './matches.repository';

interface InningsRow {
  id: string;
  match_id: string;
  innings_number: number;
  batting_team: string;
  bowling_team: string;
  total_runs: number;
  wickets: number;
  legal_balls: number;
  created_at: Date | string;
}

interface PlayerRow {
  id: string;
  name: string;
  team: string;
  role: PlayerRole;
  created_at: Date | string;
}

export interface MatchScorecard {
  match: MatchRecord;
  innings: InningsRecord[];
  players: PlayerRecord[];
  recentBalls: BallRecord[];
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapInnings(row: InningsRow): InningsRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    inningsNumber: row.innings_number,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    totalRuns: row.total_runs,
    wickets: row.wickets,
    legalBalls: row.legal_balls,
    createdAt: toIsoString(row.created_at),
  };
}

function mapPlayer(row: PlayerRow): PlayerRecord {
  return {
    id: row.id,
    name: row.name,
    team: row.team,
    role: row.role,
    createdAt: toIsoString(row.created_at),
  };
}

export async function findInningsByMatchId(
  matchId: string,
  db: Queryable = getDbPool(),
): Promise<InningsRecord[]> {
  const result = await db.query<InningsRow>(
    `SELECT i.id, i.match_id, i.innings_number, i.batting_team, i.bowling_team,
            i.total_runs, i.wickets, i.legal_balls, i.created_at
     FROM innings i
     INNER JOIN matches m ON m.id = i.match_id
     WHERE i.match_id = $1 AND i.cycle_id = m.current_cycle_id
     ORDER BY i.innings_number ASC`,
    [matchId],
  );
  return result.rows.map(mapInnings);
}

export async function findInningsByMatchAndNumber(
  matchId: string,
  inningsNumber: number,
  db: Queryable = getDbPool(),
): Promise<InningsRecord | null> {
  const result = await db.query<InningsRow>(
    `SELECT i.id, i.match_id, i.innings_number, i.batting_team, i.bowling_team,
            i.total_runs, i.wickets, i.legal_balls, i.created_at
     FROM innings i
     INNER JOIN matches m ON m.id = i.match_id
     WHERE i.match_id = $1
       AND i.cycle_id = m.current_cycle_id
       AND i.innings_number = $2`,
    [matchId, inningsNumber],
  );
  const row = result.rows[0];
  return row ? mapInnings(row) : null;
}

export async function getMatchScorecard(
  matchId: string,
  recentBallsLimit = 12,
  db: Queryable = getDbPool(),
): Promise<MatchScorecard | null> {
  const match = await findMatchById(matchId, db);
  if (!match) {
    return null;
  }

  const safeLimit = Math.max(1, Math.min(recentBallsLimit, 100));
  const [innings, recentBallsResult] = await Promise.all([
    findInningsByMatchId(matchId, db),
    db.query<Parameters<typeof mapBall>[0]>(
      `SELECT b.id, b.match_id, b.innings_id, b.seq, b.over_number, b.ball_number,
              b.striker, b.non_striker, b.bowler, b.runs_off_bat, b.extras, b.extra_type,
              b.total_runs, b.is_legal_delivery, b.wicket, b.wicket_type,
              b.dismissed_player, b.commentary, b.created_at
       FROM balls b
       INNER JOIN matches m ON m.id = b.match_id
       WHERE b.match_id = $1 AND b.cycle_id = m.current_cycle_id
       ORDER BY b.seq DESC
       LIMIT $2`,
      [matchId, safeLimit],
    ),
  ]);

  const teamNames = Array.from(
    new Set(innings.flatMap((inn) => [inn.battingTeam, inn.bowlingTeam])),
  );

  const playersResult =
    teamNames.length > 0
      ? await db.query<PlayerRow>(
          `SELECT id, name, team, role, created_at
           FROM players
           WHERE team = ANY($1::text[])
           ORDER BY team ASC, name ASC`,
          [teamNames],
        )
      : { rows: [] as PlayerRow[] };

  return {
    match,
    innings,
    players: playersResult.rows.map(mapPlayer),
    recentBalls: recentBallsResult.rows.map(mapBall),
  };
}
