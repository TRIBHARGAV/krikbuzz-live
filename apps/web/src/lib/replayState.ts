import type { BallRecord } from '@krikbuzz/shared';

export type ReplaySpeed = 1 | 2 | 4;

export interface ReconstructedReplayScoreboard {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  currentRunRate: number;
  extras: number;
  runsOffBat: number;
  fours: number;
  sixes: number;
  currentBall: BallRecord | null;
  recentBalls: BallRecord[];
}

export function formatReplayOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safeBalls / 6)}.${safeBalls % 6}`;
}

export function calculateReplayRunRate(
  totalRuns: number,
  legalBalls: number,
): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((totalRuns * 6) / legalBalls).toFixed(2));
}

/**
 * Purely reconstructs the scoreboard at `cursorIndex` (`-1` = pre-match start)
 * from persisted `balls` without mutating any live match state.
 */
export function reconstructReplayScoreboard(
  balls: BallRecord[],
  cursorIndex: number,
): ReconstructedReplayScoreboard {
  if (balls.length === 0 || cursorIndex < 0) {
    return {
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      currentRunRate: 0,
      extras: 0,
      runsOffBat: 0,
      fours: 0,
      sixes: 0,
      currentBall: null,
      recentBalls: [],
    };
  }

  const clampedIndex = Math.min(cursorIndex, balls.length - 1);
  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let runsOffBat = 0;
  let fours = 0;
  let sixes = 0;

  for (let i = 0; i <= clampedIndex; i += 1) {
    const ball = balls[i];
    if (!ball) {
      continue;
    }
    totalRuns += ball.totalRuns;
    extras += ball.extras;
    runsOffBat += ball.runsOffBat;
    if (ball.wicket) {
      wickets += 1;
    }
    if (ball.isLegalDelivery) {
      legalBalls += 1;
    }
    if (ball.runsOffBat === 4) {
      fours += 1;
    } else if (ball.runsOffBat === 6) {
      sixes += 1;
    }
  }

  const currentBall = balls[clampedIndex] ?? null;
  const recentBalls = balls.slice(Math.max(0, clampedIndex - 11), clampedIndex + 1).reverse();

  return {
    totalRuns,
    wickets,
    legalBalls,
    overs: formatReplayOvers(legalBalls),
    currentRunRate: calculateReplayRunRate(totalRuns, legalBalls),
    extras,
    runsOffBat,
    fours,
    sixes,
    currentBall,
    recentBalls,
  };
}

export function getReplayIntervalMs(speed: ReplaySpeed): number {
  switch (speed) {
    case 4:
      return 300;
    case 2:
      return 600;
    default:
      return 1200;
  }
}
