import type {
  AskMatchRequest,
  AskMatchResponse,
  AuthResponse,
  ChatMessagesPageResponse,
  CreateChatMessageRequest,
  CreateChatMessageResponse,
  HealthResponse,
  LoginRequest,
  MatchBallsResponse,
  MatchDetailResponse,
  MatchLeaderboardResponse,
  MatchListResponse,
  MatchPlayersResponse,
  MatchPredictionStatsResponse,
  MatchReplayResponse,
  MatchScorecardResponse,
  SignupRequest,
  SubmitPredictionRequest,
  SubmitPredictionResponse,
  UserPredictionsResponse,
} from '@krikbuzz/shared';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function isHealthResponse(payload: unknown): payload is HealthResponse {
  if (typeof payload !== 'object' || payload === null) {
    return false;
  }
  const record = payload as Record<string, unknown>;
  return record.status === 'ok';
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as {
      error?: { code?: string; message?: string };
      message?: string;
    };
    const code = body.error?.code ?? `HTTP_${response.status}`;
    const message =
      body.error?.message ??
      body.message ??
      `API responded with HTTP ${response.status}`;
    return new ApiError(response.status, code, message);
  } catch {
    return new ApiError(
      response.status,
      `HTTP_${response.status}`,
      `API responded with HTTP ${response.status}`,
    );
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const HEALTH_REQUEST_TIMEOUT_MS = 10_000;

export function normalizeApiBaseUrl(rawUrl: string): string {
  const cleaned = rawUrl.trim().replace(/^['"]|['"]$/g, '');
  if (!cleaned) {
    return '';
  }

  let withScheme = cleaned;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(withScheme)) {
    const isLocal = /^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(withScheme);
    withScheme = `${isLocal ? 'http' : 'https'}://${withScheme}`;
  }

  return withScheme.replace(/\/+$/, '');
}

export function resolveApiUrl(path: string): string {
  const baseUrl = normalizeApiBaseUrl(process.env.NEXT_PUBLIC_API_URL ?? '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (!baseUrl) {
    return normalizedPath;
  }
  return `${baseUrl}${normalizedPath}`;
}

async function requestJson<T>(
  url: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    token?: string | null;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, timeoutMs);

  const onCallerAbort = () => {
    timeoutController.abort();
  };
  if (options.signal) {
    if (options.signal.aborted) {
      clearTimeout(timeoutId);
      timeoutController.abort();
    } else {
      options.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  try {
    const targetUrl = resolveApiUrl(url);
    const response = await fetch(targetUrl, {
      method: options.method ?? 'GET',
      headers,
      body:
        options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
      signal: timeoutController.signal,
    });

    if (!response.ok) {
      throw await parseErrorResponse(response);
    }

    return (await response.json()) as T;
  } catch (err) {
    if (timedOut) {
      throw new ApiError(
        408,
        'REQUEST_TIMEOUT',
        `API request to ${url} timed out after ${Math.round(timeoutMs / 1000)}s.`,
      );
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    options.signal?.removeEventListener('abort', onCallerAbort);
  }
}

export async function fetchApiHealth(
  signal?: AbortSignal,
): Promise<HealthResponse> {
  const data = await requestJson<unknown>('/api/health', {
    signal,
    timeoutMs: HEALTH_REQUEST_TIMEOUT_MS,
  });
  if (!isHealthResponse(data)) {
    throw new Error('Unexpected payload returned by /api/health');
  }
  return data;
}

export async function fetchMatches(
  signal?: AbortSignal,
): Promise<MatchListResponse> {
  return requestJson<MatchListResponse>('/api/matches', { signal });
}

export async function fetchMatchDetail(
  matchId: string,
  signal?: AbortSignal,
): Promise<MatchDetailResponse> {
  return requestJson<MatchDetailResponse>(
    `/api/matches/${encodeURIComponent(matchId)}`,
    { signal },
  );
}

export async function fetchMatchScorecard(
  matchId: string,
  signal?: AbortSignal,
): Promise<MatchScorecardResponse> {
  return requestJson<MatchScorecardResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/scorecard`,
    { signal },
  );
}

export async function fetchMatchBallsSince(
  matchId: string,
  since: number,
  signal?: AbortSignal,
): Promise<MatchBallsResponse> {
  const safeSince = Math.max(0, Math.floor(since));
  return requestJson<MatchBallsResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${safeSince}`,
    { signal },
  );
}

export async function fetchMatchPlayers(
  matchId: string,
  signal?: AbortSignal,
): Promise<MatchPlayersResponse> {
  return requestJson<MatchPlayersResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/players`,
    { signal },
  );
}

export async function fetchMatchReplay(
  matchId: string,
  options: { cycleId?: number; inningsNumber?: number } = {},
  signal?: AbortSignal,
): Promise<MatchReplayResponse> {
  const params = new URLSearchParams();
  if (options.cycleId !== undefined) {
    params.set('cycleId', String(options.cycleId));
  }
  if (options.inningsNumber !== undefined) {
    params.set('innings', String(options.inningsNumber));
  }
  const qs = params.toString();
  return requestJson<MatchReplayResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/replay${qs ? `?${qs}` : ''}`,
    { signal },
  );
}

export async function loginUser(payload: LoginRequest): Promise<AuthResponse> {
  return requestJson<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: payload,
  });
}

export async function signupUser(payload: SignupRequest): Promise<AuthResponse> {
  return requestJson<AuthResponse>('/api/auth/signup', {
    method: 'POST',
    body: payload,
  });
}

export async function submitPredictionApi(
  payload: SubmitPredictionRequest,
  token: string,
): Promise<SubmitPredictionResponse> {
  return requestJson<SubmitPredictionResponse>('/api/predictions', {
    method: 'POST',
    body: payload,
    token,
  });
}

export async function fetchMyPredictions(
  matchId: string,
  token: string,
  signal?: AbortSignal,
): Promise<UserPredictionsResponse> {
  return requestJson<UserPredictionsResponse>(
    `/api/predictions/me?matchId=${encodeURIComponent(matchId)}`,
    { token, signal },
  );
}

export async function fetchMatchPredictionStats(
  matchId: string,
  filters?: { inningsNumber?: number; overNumber?: number },
  signal?: AbortSignal,
): Promise<MatchPredictionStatsResponse> {
  const params = new URLSearchParams();
  if (filters?.inningsNumber !== undefined) {
    params.set('inningsNumber', String(filters.inningsNumber));
  }
  if (filters?.overNumber !== undefined) {
    params.set('overNumber', String(filters.overNumber));
  }
  const qs = params.toString();
  return requestJson<MatchPredictionStatsResponse>(
    `/api/predictions/${encodeURIComponent(matchId)}/stats${qs ? `?${qs}` : ''}`,
    { signal },
  );
}

export async function fetchMatchLeaderboard(
  matchId: string,
  options: { limit?: number; offset?: number } = {},
  signal?: AbortSignal,
): Promise<MatchLeaderboardResponse> {
  const params = new URLSearchParams();
  if (options.limit !== undefined) {
    params.set('limit', String(options.limit));
  }
  if (options.offset !== undefined) {
    params.set('offset', String(options.offset));
  }
  const qs = params.toString();
  return requestJson<MatchLeaderboardResponse>(
    `/api/predictions/${encodeURIComponent(matchId)}/leaderboard${qs ? `?${qs}` : ''}`,
    { signal },
  );
}

export async function fetchMatchChatMessages(
  matchId: string,
  options: { limit?: number; before?: string } = {},
  signal?: AbortSignal,
): Promise<ChatMessagesPageResponse> {
  const params = new URLSearchParams();
  if (options.limit !== undefined) {
    params.set('limit', String(options.limit));
  }
  if (options.before) {
    params.set('before', options.before);
  }
  const qs = params.toString();
  return requestJson<ChatMessagesPageResponse>(
    `/api/chat/${encodeURIComponent(matchId)}/messages${qs ? `?${qs}` : ''}`,
    { signal },
  );
}

export async function postMatchChatMessageApi(
  matchId: string,
  payload: CreateChatMessageRequest,
  token: string,
  signal?: AbortSignal,
): Promise<CreateChatMessageResponse> {
  return requestJson<CreateChatMessageResponse>(
    `/api/chat/${encodeURIComponent(matchId)}/messages`,
    {
      method: 'POST',
      body: payload,
      token,
      signal,
    },
  );
}

export async function askMatchApi(
  matchId: string,
  payload: AskMatchRequest,
  token: string,
  signal?: AbortSignal,
): Promise<AskMatchResponse> {
  return requestJson<AskMatchResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    {
      method: 'POST',
      body: payload,
      token,
      signal,
    },
  );
}
