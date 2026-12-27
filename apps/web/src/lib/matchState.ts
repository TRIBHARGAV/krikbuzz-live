import type {
  BallRecord,
  ChatMessageRecord,
  InningsScoreboardItem,
  MatchScorecardResponse,
  WsBallCommentaryMessage,
  WsBallDeliveryMessage,
  WsChatMessagePayload,
  WsMatchStatusMessage,
} from '@krikbuzz/shared';

const MAX_RECENT_BALLS = 24;

export interface ResolveWebSocketUrlOptions {
  matchId?: string | null;
  since?: number;
}

/**
 * Normalizes and validates a configured WebSocket or HTTP base URL into a valid
 * `ws://` or `wss://` URL ending in `/ws` (without duplicating `/ws`).
 * Repairs common accidental scheme typos such as `ss://` -> `wss://`.
 */
export function normalizeAndValidateWebSocketUrl(rawUrl: string): string {
  const cleaned = rawUrl.trim().replace(/^['"]|['"]$/g, '');
  if (!cleaned) {
    throw new Error('WebSocket URL must not be empty');
  }

  let withScheme = cleaned;
  if (/^ss:\/\//i.test(withScheme)) {
    withScheme = `wss://${withScheme.slice(5)}`;
  } else if (/^https:\/\//i.test(withScheme)) {
    withScheme = `wss://${withScheme.slice(8)}`;
  } else if (/^http:\/\//i.test(withScheme)) {
    withScheme = `ws://${withScheme.slice(7)}`;
  } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(withScheme)) {
    const isLocal = /^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(withScheme);
    withScheme = `${isLocal ? 'ws' : 'wss'}://${withScheme}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error(`Invalid WebSocket URL: "${rawUrl}"`);
  }

  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    throw new Error(
      `Invalid WebSocket protocol "${parsed.protocol}" in "${rawUrl}". Expected ws: or wss:.`,
    );
  }

  if (!parsed.hostname) {
    throw new Error(`WebSocket URL is missing hostname: "${rawUrl}"`);
  }

  const trimmedPath = parsed.pathname.replace(/\/+$/, '');
  if (!trimmedPath) {
    parsed.pathname = '/ws';
  } else if (!trimmedPath.endsWith('/ws')) {
    parsed.pathname = `${trimmedPath}/ws`;
  } else {
    parsed.pathname = trimmedPath;
  }

  return parsed.toString();
}

export function resolveWebSocketUrl(
  options: ResolveWebSocketUrlOptions = {},
): string {
  const configuredWs = process.env.NEXT_PUBLIC_WS_URL?.trim();
  const configuredApi = process.env.NEXT_PUBLIC_API_URL?.trim();

  let baseWsUrl: string;

  if (configuredWs) {
    baseWsUrl = normalizeAndValidateWebSocketUrl(configuredWs);
  } else if (configuredApi) {
    baseWsUrl = normalizeAndValidateWebSocketUrl(configuredApi);
  } else if (typeof window === 'undefined') {
    baseWsUrl = 'ws://localhost:4000/ws';
  } else {
    const { protocol, hostname, port, host } = window.location;
    const isLocalDev =
      (hostname === 'localhost' || hostname === '127.0.0.1') && port === '3000';

    if (isLocalDev) {
      baseWsUrl = `ws://${hostname}:4000/ws`;
    } else if (hostname.endsWith('.vercel.app')) {
      throw new Error(
        'WebSocket URL is not configured. Set NEXT_PUBLIC_WS_URL or NEXT_PUBLIC_API_URL.',
      );
    } else {
      const wsProtocol = protocol === 'https:' ? 'wss:' : 'ws:';
      baseWsUrl = normalizeAndValidateWebSocketUrl(`${wsProtocol}//${host}/ws`);
    }
  }

  const finalUrl = new URL(baseWsUrl);
  const matchId = options.matchId?.trim();
  if (matchId) {
    finalUrl.searchParams.set('matchId', matchId);
    if (
      options.since !== undefined &&
      Number.isInteger(options.since) &&
      options.since >= 0
    ) {
      finalUrl.searchParams.set('since', String(options.since));
    }
  }

  return finalUrl.toString();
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

/**
 * Attaches asynchronously generated AI ball commentary onto the matching ball
 * in `recentBalls` when `ball_commentary` arrives over WebSocket.
 */
export function applyBallCommentaryToScorecard(
  current: MatchScorecardResponse | null,
  msg: WsBallCommentaryMessage,
): MatchScorecardResponse | null {
  if (!current || current.match.id !== msg.matchId) {
    return current;
  }

  let updated = false;
  const nextRecentBalls = current.recentBalls.map((ball) => {
    if (ball.seq !== msg.ballSeq) {
      return ball;
    }
    updated = true;
    return {
      ...ball,
      aiCommentary: msg.commentary,
    };
  });

  if (!updated) {
    return current;
  }

  return {
    ...current,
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

export interface OverPredictionWindow {
  inningsNumber: number;
  currentOver: number;
  hasBallInCurrentOver: boolean;
  isMatchClosed: boolean;
  upcomingOvers: number[];
}

export function getOverPredictionWindow(
  scorecard: MatchScorecardResponse,
  maxOvers = 20,
): OverPredictionWindow {
  const inningsNumber = scorecard.currentInningsNumber;
  const legalBalls = scorecard.currentInnings?.legalBalls ?? 0;
  const currentOver = Math.floor(legalBalls / 6) + 1;
  const hasBallInCurrentOver =
    legalBalls % 6 > 0 ||
    scorecard.recentBalls.some(
      (b) =>
        b.inningsId === scorecard.currentInnings?.id &&
        b.overNumber === currentOver,
    );
  const isMatchClosed =
    scorecard.status === 'completed' ||
    (scorecard.currentInnings?.wickets ?? 0) >= 10;

  if (isMatchClosed) {
    return {
      inningsNumber,
      currentOver,
      hasBallInCurrentOver,
      isMatchClosed,
      upcomingOvers: [],
    };
  }

  const firstOpenOver = hasBallInCurrentOver ? currentOver + 1 : currentOver;
  const upcomingOvers = [firstOpenOver, firstOpenOver + 1, firstOpenOver + 2].filter(
    (over) => over <= maxOvers,
  );

  return {
    inningsNumber,
    currentOver,
    hasBallInCurrentOver,
    isMatchClosed,
    upcomingOvers,
  };
}

/**
 * Reconciles REST chat history and live WebSocket `chat_message` payloads,
 * deduplicating by message ID and maintaining strict chronological order.
 */
export function mergeChatMessages(
  existing: readonly ChatMessageRecord[],
  incoming: readonly (ChatMessageRecord | WsChatMessagePayload)[],
  maxMessages = 200,
): ChatMessageRecord[] {
  const byId = new Map<string, ChatMessageRecord>();

  for (const msg of existing) {
    byId.set(msg.id, msg);
  }

  for (const item of incoming) {
    const normalized: ChatMessageRecord =
      'moderationStatus' in item
        ? item
        : {
            ...item,
            moderationStatus: 'approved',
          };
    byId.set(normalized.id, normalized);
  }

  const sorted = Array.from(byId.values()).sort((a, b) => {
    const timeDiff =
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return a.id.localeCompare(b.id);
  });

  if (sorted.length <= maxMessages) {
    return sorted;
  }
  return sorted.slice(sorted.length - maxMessages);
}
