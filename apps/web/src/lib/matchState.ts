import type {
  BallRecord,
  InningsScoreboardItem,
  MatchScorecardResponse,
  WsBallDeliveryMessage,
  WsMatchStatusMessage,
} from '@krikbuzz/shared';

const MAX_RECENT_BALLS = 24;

export function resolveWebSocketUrl(): string {
  const configured = process.env.NEXT_PUBLIC_WS_URL?.trim();
  if (configured) {
    return configured;
  }

  if (typeof window === 'undefined') {
    return 'ws://localhost:4000/ws';
  }

  const { protocol, hostname, port, host } = window.location;
  const isLocalDev =
    (hostname === 'localhost' || hostname === '127.0.0.1') && port === '3000';

  if (isLocalDev) {
    return `ws://${hostname}:4000/ws`;
  }

  const wsProtocol = protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProtocol}//${host}/ws`;
}

/**
 * Exponential backoff (1s -> 2s -> 4s -> 8s -> 16s -> 30s cap) with 0-500ms jitter.
 */
export function calculateReconnectDelayMs(
  attempt: number,
  random: () => number = Math.random,
): number {
  const boundedAttempt = Math.max(0, Math.min(attempt, 5));
  const baseDelay = Math.min(30_000, 1000 * 2 ** boundedAttempt);
  const jitter = Math.floor(random() * 500);
  return baseDelay + jitter;
}

/**
 * Applies a committed WebSocket `ball_delivery` message onto the current scorecard
 * state while ignoring duplicate or out-of-order sequence numbers.
 */
export function applyBallDeliveryToScorecard(
  current: MatchScorecardResponse | null,
  msg: WsBallDeliveryMessage,
): MatchScorecardResponse | null {
  if (!current || current.match.id !== msg.matchId) {
    return current;
  }

  if (
    msg.seq <= current.latestSeq ||
    current.recentBalls.some((b) => b.seq === msg.seq)
  ) {
    return current;
  }

  const updatedInnings: InningsScoreboardItem[] = current.innings.map((inn) => {
    if (inn.id !== msg.ball.inningsId) {
      return inn;
    }
    return {
      ...inn,
      totalRuns: msg.innings.totalRuns,
      wickets: msg.innings.wickets,
      legalBalls: msg.innings.legalBalls,
      overs: msg.innings.overs,
      currentRunRate: msg.innings.currentRunRate,
    };
  });

  const updatedCurrentInnings =
    updatedInnings.find(
      (inn) => inn.inningsNumber === current.currentInningsNumber,
    ) ??
    updatedInnings.find((inn) => inn.id === msg.ball.inningsId) ??
    current.currentInnings;

  const nextRecentBalls = [msg.ball, ...current.recentBalls].slice(
    0,
    MAX_RECENT_BALLS,
  );

  return {
    ...current,
    latestSeq: msg.seq,
    currentInnings: updatedCurrentInnings,
    innings: updatedInnings,
    recentBalls: nextRecentBalls,
  };
}

export function applyMatchStatusToScorecard(
  current: MatchScorecardResponse | null,
  msg: WsMatchStatusMessage,
): MatchScorecardResponse | null {
  if (!current || current.match.id !== msg.matchId) {
    return current;
  }

  const nextCurrentInnings =
    current.innings.find((inn) => inn.inningsNumber === msg.currentInnings) ??
    current.currentInnings;

  return {
    ...current,
    status: msg.status,
    currentInningsNumber: msg.currentInnings,
    currentInnings: nextCurrentInnings,
    match: {
      ...current.match,
      status: msg.status,
      currentInnings: msg.currentInnings,
    },
  };
}

export function mergeMissedBallsIntoScorecard(
  scorecard: MatchScorecardResponse,
  missedBalls: readonly BallRecord[],
): MatchScorecardResponse {
  if (missedBalls.length === 0) {
    return scorecard;
  }

  const bySeq = new Map<number, BallRecord>();
  for (const ball of scorecard.recentBalls) {
    bySeq.set(ball.seq, ball);
  }
  for (const ball of missedBalls) {
    bySeq.set(ball.seq, ball);
  }

  const mergedBalls = Array.from(bySeq.values())
    .sort((a, b) => b.seq - a.seq)
    .slice(0, MAX_RECENT_BALLS);

  const highestSeq = mergedBalls[0]?.seq ?? scorecard.latestSeq;

  return {
    ...scorecard,
    latestSeq: Math.max(scorecard.latestSeq, highestSeq),
    recentBalls: mergedBalls,
  };
}
