import type {
  HealthResponse,
  MatchBallsResponse,
  MatchDetailResponse,
  MatchListResponse,
  MatchPlayersResponse,
  MatchScorecardResponse,
} from '@krikbuzz/shared';

function isHealthResponse(payload: unknown): payload is HealthResponse {
  if (typeof payload !== 'object' || payload === null) {
    return false;
  }
  const record = payload as Record<string, unknown>;
  return record.status === 'ok';
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
    cache: 'no-store',
    signal,
  });

  if (!response.ok) {
    throw new Error(`API responded with HTTP ${response.status}`);
  }

  return (await response.json()) as T;
}

export async function fetchApiHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const data = await fetchJson<unknown>('/api/health', signal);
  if (!isHealthResponse(data)) {
    throw new Error('Unexpected payload returned by /api/health');
  }
  return data;
}

export async function fetchMatches(
  signal?: AbortSignal,
): Promise<MatchListResponse> {
  return fetchJson<MatchListResponse>('/api/matches', signal);
}

export async function fetchMatchDetail(
  matchId: string,
  signal?: AbortSignal,
): Promise<MatchDetailResponse> {
  return fetchJson<MatchDetailResponse>(
    `/api/matches/${encodeURIComponent(matchId)}`,
    signal,
  );
}

export async function fetchMatchScorecard(
  matchId: string,
  signal?: AbortSignal,
): Promise<MatchScorecardResponse> {
  return fetchJson<MatchScorecardResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/scorecard`,
    signal,
  );
}

export async function fetchMatchBallsSince(
  matchId: string,
  since: number,
  signal?: AbortSignal,
): Promise<MatchBallsResponse> {
  const safeSince = Math.max(0, Math.floor(since));
  return fetchJson<MatchBallsResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${safeSince}`,
    signal,
  );
}

export async function fetchMatchPlayers(
  matchId: string,
  signal?: AbortSignal,
): Promise<MatchPlayersResponse> {
  return fetchJson<MatchPlayersResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/players`,
    signal,
  );
}
