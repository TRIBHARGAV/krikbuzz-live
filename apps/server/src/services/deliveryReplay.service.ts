import type {
  BallRecord,
  InningsScoringState,
  WsBallDeliveryMessage,
} from '@krikbuzz/shared';
import { getDbPool, type Queryable } from '../db/client';
import { findBallsAfterSeq } from '../repositories/balls.repository';
import { findInningsByMatchId } from '../repositories/innings.repository';
import {
  calculateInningsScore,
  createInningsState,
} from './cricketScoring';

interface InningsBatExtrasRow {
  innings_id: string;
  runs_off_bat: number;
  extras: number;
}

/**
 * Retrieves missed deliveries for `matchId` with `seq > afterSeq` in ascending order
 * and reconstructs the exact `InningsScoringState` snapshot at each replayed ball.
 */
export async function getMatchReplayDeliveries(
  matchId: string,
  afterSeq: number,
  limit = 500,
  db: Queryable = getDbPool(),
): Promise<WsBallDeliveryMessage[]> {
  const balls = await findBallsAfterSeq(matchId, afterSeq, limit, db);
  if (balls.length === 0) {
    return [];
  }

  const [inningsList, sumsRes] = await Promise.all([
    findInningsByMatchId(matchId, db),
    db.query<InningsBatExtrasRow>(
      `SELECT innings_id,
              COALESCE(SUM(runs_off_bat), 0)::int AS runs_off_bat,
              COALESCE(SUM(extras), 0)::int AS extras
       FROM balls
       WHERE match_id = $1
       GROUP BY innings_id`,
      [matchId],
    ),
  ]);

  const sumsByInnings = new Map<string, { runsOffBat: number; extras: number }>(
    sumsRes.rows.map((r) => [
      r.innings_id,
      { runsOffBat: r.runs_off_bat, extras: r.extras },
    ]),
  );

  // Group replayed balls by inningsId so we can compute the exact base state
  // right before the first replayed ball of each innings.
  const replayedTotalsByInnings = new Map<
    string,
    {
      totalRuns: number;
      runsOffBat: number;
      extras: number;
      wickets: number;
      legalBalls: number;
    }
  >();

  for (const ball of balls) {
    const acc = replayedTotalsByInnings.get(ball.inningsId) ?? {
      totalRuns: 0,
      runsOffBat: 0,
      extras: 0,
      wickets: 0,
      legalBalls: 0,
    };
    acc.totalRuns += ball.totalRuns;
    acc.runsOffBat += ball.runsOffBat;
    acc.extras += ball.extras;
    acc.wickets += ball.wicket ? 1 : 0;
    acc.legalBalls += ball.isLegalDelivery ? 1 : 0;
    replayedTotalsByInnings.set(ball.inningsId, acc);
  }

  const runningStateByInnings = new Map<string, InningsScoringState>();
  for (const inn of inningsList) {
    const sums = sumsByInnings.get(inn.id) ?? { runsOffBat: 0, extras: 0 };
    const replayedDelta = replayedTotalsByInnings.get(inn.id) ?? {
      totalRuns: 0,
      runsOffBat: 0,
      extras: 0,
      wickets: 0,
      legalBalls: 0,
    };

    const baseState = createInningsState({
      totalRuns: Math.max(0, inn.totalRuns - replayedDelta.totalRuns),
      wickets: Math.max(0, inn.wickets - replayedDelta.wickets),
      legalBalls: Math.max(0, inn.legalBalls - replayedDelta.legalBalls),
      runsOffBat: Math.max(0, sums.runsOffBat - replayedDelta.runsOffBat),
      extras: Math.max(0, sums.extras - replayedDelta.extras),
    });
    runningStateByInnings.set(inn.id, baseState);
  }

  const replayMessages: WsBallDeliveryMessage[] = [];

  for (const ball of balls) {
    const prevState =
      runningStateByInnings.get(ball.inningsId) ?? createInningsState();
    const summary = calculateInningsScore([ball], prevState);
    const nextState: InningsScoringState = {
      ...summary,
      runsOffBat: prevState.runsOffBat + ball.runsOffBat,
      extras: prevState.extras + ball.extras,
      inningsCompleted: summary.wickets >= 10,
    };
    runningStateByInnings.set(ball.inningsId, nextState);

    replayMessages.push(buildBallDeliveryMessage(ball, nextState));
  }

  return replayMessages;
}

export function buildBallDeliveryMessage(
  ball: BallRecord,
  innings: InningsScoringState,
): WsBallDeliveryMessage {
  return {
    type: 'ball_delivery',
    matchId: ball.matchId,
    seq: ball.seq,
    ball,
    innings,
  };
}
