import type {
  InningsRecord,
  InningsScoreboardItem,
  MatchBallsResponse,
  MatchDetailResponse,
  MatchListResponse,
  MatchPlayersResponse,
  MatchScorecardResponse,
  PlayerMatchStats,
  PlayerRecord,
  PlayerRole,
} from '@krikbuzz/shared';
import { getDbPool, type Queryable } from '../db/client';
import { findAiCommentaryByMatch } from '../repositories/aiCommentary.repository';
import { findBallsAfterSeq, getLatestBallSeq } from '../repositories/balls.repository';
import {
  findInningsByMatchId,
  getMatchScorecard,
} from '../repositories/innings.repository';
import { findMatchById, listMatches } from '../repositories/matches.repository';
import { AppError } from '../utils/AppError';
import { calculateRunRate, formatOvers } from './cricketScoring';

interface PlayerRow {
  id: string;
  name: string;
  team: string;
  role: PlayerRole;
  created_at: Date | string;
}

interface BattingAggRow {
  striker: string;
  runs: number;
  balls_faced: number;
  fours: number;
  sixes: number;
}

interface BowlingAggRow {
  bowler: string;
  legal_balls: number;
  runs_conceded: number;
  wickets: number;
}

interface DismissedPlayerRow {
  dismissed_player: string;
}

function toInningsScoreboardItem(innings: InningsRecord): InningsScoreboardItem {
  return {
    ...innings,
    overs: formatOvers(innings.legalBalls),
    currentRunRate: calculateRunRate(innings.totalRuns, innings.legalBalls),
  };
}

export async function getMatchesList(
  db: Queryable = getDbPool(),
): Promise<MatchListResponse> {
  const matches = await listMatches(db);
  return { matches };
}

export async function getMatchDetail(
  matchId: string,
  db: Queryable = getDbPool(),
): Promise<MatchDetailResponse> {
  const match = await findMatchById(matchId, db);
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
  }

  const innings = await findInningsByMatchId(matchId, db);
  return {
    match,
    innings: innings.map(toInningsScoreboardItem),
  };
}

export async function getMatchBallsSince(
  matchId: string,
  since: number,
  limit = 200,
  db: Queryable = getDbPool(),
): Promise<MatchBallsResponse> {
  const match = await findMatchById(matchId, db);
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
  }

  const balls = await findBallsAfterSeq(matchId, since, limit, db);
  if (balls.length === 0) {
    return { balls };
  }
  const aiRecords = await findAiCommentaryByMatch(matchId, 200, db);
  const aiBySeq = new Map(aiRecords.map((r) => [r.ballSeq, r.commentary]));
  return {
    balls: balls.map((b) => {
      const aiCommentary = aiBySeq.get(b.seq);
      return aiCommentary !== undefined ? { ...b, aiCommentary } : b;
    }),
  };
}

export async function getMatchScoreboard(
  matchId: string,
  recentBallsLimit = 12,
  db: Queryable = getDbPool(),
): Promise<MatchScorecardResponse> {
  const scorecard = await getMatchScorecard(matchId, recentBallsLimit, db);
  if (!scorecard) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
  }

  const inningsItems = scorecard.innings.map(toInningsScoreboardItem);
  const currentInnings =
    inningsItems.find(
      (inn) => inn.inningsNumber === scorecard.match.currentInnings,
    ) ??
    inningsItems[0] ??
    null;

  const latestSeq =
    scorecard.recentBalls[0]?.seq ?? (await getLatestBallSeq(matchId, db));

  const aiRecords =
    scorecard.recentBalls.length > 0
      ? await findAiCommentaryByMatch(matchId, 50, db)
      : [];
  const aiBySeq = new Map(aiRecords.map((r) => [r.ballSeq, r.commentary]));
  const enrichedBalls = scorecard.recentBalls.map((b) => {
    const aiCommentary = aiBySeq.get(b.seq);
    return aiCommentary !== undefined ? { ...b, aiCommentary } : b;
  });

  return {
    match: scorecard.match,
    status: scorecard.match.status,
    currentInningsNumber: scorecard.match.currentInnings,
    currentInnings,
    innings: inningsItems,
    latestSeq,
    recentBalls: enrichedBalls,
    players: scorecard.players,
  };
}

export async function getMatchPlayersWithStats(
  matchId: string,
  db: Queryable = getDbPool(),
): Promise<MatchPlayersResponse> {
  const match = await findMatchById(matchId, db);
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
  }

  const innings = await findInningsByMatchId(matchId, db);
  const activeInnings =
    innings.find((inn) => inn.inningsNumber === match.currentInnings) ??
    innings[0] ??
    null;
  const teamNames = Array.from(
    new Set(innings.flatMap((inn) => [inn.battingTeam, inn.bowlingTeam])),
  );

  if (teamNames.length === 0 || !activeInnings) {
    return { matchId, players: [] };
  }

  // Batched SQL queries (no per-player N+1 queries) deriving stats solely from
  // deliveries in the active simulation cycle AND active innings.
  const [playersRes, battingRes, bowlingRes, dismissedRes] = await Promise.all([
    db.query<PlayerRow>(
      `SELECT id, name, team, role, created_at
       FROM players
       WHERE team = ANY($1::text[])
       ORDER BY team ASC, created_at ASC`,
      [teamNames],
    ),
    db.query<BattingAggRow>(
      `SELECT b.striker,
              COALESCE(SUM(b.runs_off_bat), 0)::int AS runs,
              COUNT(*) FILTER (WHERE b.extra_type IS DISTINCT FROM 'wide')::int AS balls_faced,
              COUNT(*) FILTER (WHERE b.runs_off_bat = 4)::int AS fours,
              COUNT(*) FILTER (WHERE b.runs_off_bat = 6)::int AS sixes
       FROM balls b
       INNER JOIN matches m ON m.id = b.match_id
       WHERE b.match_id = $1
         AND b.innings_id = $2
         AND b.cycle_id = m.current_cycle_id
       GROUP BY b.striker`,
      [matchId, activeInnings.id],
    ),
    db.query<BowlingAggRow>(
      `SELECT b.bowler,
              COUNT(*) FILTER (WHERE b.is_legal_delivery = TRUE)::int AS legal_balls,
              (
                COALESCE(SUM(b.runs_off_bat), 0) +
                COALESCE(SUM(b.extras) FILTER (WHERE b.extra_type IN ('wide', 'no_ball')), 0)
              )::int AS runs_conceded,
              COUNT(*) FILTER (WHERE b.wicket = TRUE AND b.wicket_type IS DISTINCT FROM 'run_out')::int AS wickets
       FROM balls b
       INNER JOIN matches m ON m.id = b.match_id
       WHERE b.match_id = $1
         AND b.innings_id = $2
         AND b.cycle_id = m.current_cycle_id
       GROUP BY b.bowler`,
      [matchId, activeInnings.id],
    ),
    db.query<DismissedPlayerRow>(
      `SELECT DISTINCT b.dismissed_player
       FROM balls b
       INNER JOIN matches m ON m.id = b.match_id
       WHERE b.match_id = $1
         AND b.innings_id = $2
         AND b.cycle_id = m.current_cycle_id
         AND b.wicket = TRUE
         AND b.dismissed_player IS NOT NULL`,
      [matchId, activeInnings.id],
    ),
  ]);

  const battingByPlayer = new Map<string, BattingAggRow>(
    battingRes.rows.map((r) => [r.striker, r]),
  );
  const bowlingByPlayer = new Map<string, BowlingAggRow>(
    bowlingRes.rows.map((r) => [r.bowler, r]),
  );
  const dismissedSet = new Set<string>(
    dismissedRes.rows.map((r) => r.dismissed_player),
  );

  const players: PlayerMatchStats[] = playersRes.rows.map(
    (row: Omit<PlayerRecord, 'createdAt'> & { created_at: Date | string }) => {
      const bat = battingByPlayer.get(row.name);
      const bowl = bowlingByPlayer.get(row.name);
      const legalBalls = bowl?.legal_balls ?? 0;

      return {
        playerId: row.id,
        name: row.name,
        team: row.team,
        role: row.role,
        batting: {
          runs: bat?.runs ?? 0,
          ballsFaced: bat?.balls_faced ?? 0,
          fours: bat?.fours ?? 0,
          sixes: bat?.sixes ?? 0,
          isOut: dismissedSet.has(row.name),
        },
        bowling: {
          legalBalls,
          overs: formatOvers(legalBalls),
          runsConceded: bowl?.runs_conceded ?? 0,
          wickets: bowl?.wickets ?? 0,
        },
      };
    },
  );

  return { matchId, players };
}
