'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  MatchPlayersResponse,
  MatchScorecardResponse,
  WsBallDeliveryMessage,
  WsMatchStatusMessage,
} from '@krikbuzz/shared';
import { ConnectionErrorState } from '@/components/ConnectionErrorState';
import { LiveScoreboardCard } from '@/components/LiveScoreboardCard';
import { MatchEmptyState } from '@/components/MatchEmptyState';
import { Navbar } from '@/components/Navbar';
import { ScoreboardSkeleton } from '@/components/ScoreboardSkeleton';
import { Badge } from '@/components/ui/badge';
import { useBackendHealth } from '@/hooks/useBackendHealth';
import { useMatchSocket } from '@/hooks/useMatchSocket';
import {
  fetchMatchBallsSince,
  fetchMatches,
  fetchMatchPlayers,
  fetchMatchScorecard,
} from '@/lib/api';
import {
  applyBallDeliveryToScorecard,
  applyMatchStatusToScorecard,
  mergeMissedBallsIntoScorecard,
} from '@/lib/matchState';

export function MatchCentreShell() {
  const { status, errorMessage, lastCheckedAt, isRetrying, retry } =
    useBackendHealth();

  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [scorecard, setScorecard] = useState<MatchScorecardResponse | null>(
    null,
  );
  const [playersData, setPlayersData] = useState<MatchPlayersResponse | null>(
    null,
  );
  const [matchLoaded, setMatchLoaded] = useState(false);
  const [matchLoadError, setMatchLoadError] = useState<string | null>(null);
  const [matchLoadAttempt, setMatchLoadAttempt] = useState(0);
  const [isRefreshingMatch, setIsRefreshingMatch] = useState(false);

  useEffect(() => {
    if (status !== 'connected') {
      return;
    }

    const controller = new AbortController();

    async function fetchInitialMatch(): Promise<void> {
      try {
        const listRes = await fetchMatches(controller.signal);
        if (controller.signal.aborted) {
          return;
        }

        const targetMatch =
          listRes.matches.find((m) => m.id === 'demo') ?? listRes.matches[0];

        if (!targetMatch) {
          setSelectedMatchId(null);
          setScorecard(null);
          setPlayersData(null);
          setMatchLoadError(null);
          setMatchLoaded(true);
          return;
        }

        const [card, players] = await Promise.all([
          fetchMatchScorecard(targetMatch.id, controller.signal),
          fetchMatchPlayers(targetMatch.id, controller.signal),
        ]);
        if (controller.signal.aborted) {
          return;
        }

        setSelectedMatchId(targetMatch.id);
        setScorecard(card);
        setPlayersData(players);
        setMatchLoadError(null);
        setMatchLoaded(true);
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        setMatchLoadError(
          err instanceof Error
            ? err.message
            : 'Unable to load match scorecard data',
        );
        setMatchLoaded(true);
      }
    }

    void fetchInitialMatch();

    return () => {
      controller.abort();
    };
  }, [status, matchLoadAttempt]);

  const matchLoading = status === 'connected' && !matchLoaded && !matchLoadError;

  const retryLoadMatchData = useCallback(() => {
    setMatchLoadError(null);
    setMatchLoaded(false);
    setMatchLoadAttempt((prev) => prev + 1);
  }, []);

  const reconcileWithRest = useCallback(
    async (sinceSeq: number) => {
      if (!selectedMatchId) {
        return;
      }
      setIsRefreshingMatch(true);
      try {
        const [card, missed, players] = await Promise.all([
          fetchMatchScorecard(selectedMatchId),
          fetchMatchBallsSince(selectedMatchId, sinceSeq),
          fetchMatchPlayers(selectedMatchId),
        ]);
        const merged = mergeMissedBallsIntoScorecard(card, missed.balls);
        setScorecard(merged);
        setPlayersData(players);
      } catch {
        // Keep current UI state if a background reconciliation fails transiently.
      } finally {
        setIsRefreshingMatch(false);
      }
    },
    [selectedMatchId],
  );

  const handleBallDelivery = useCallback((msg: WsBallDeliveryMessage) => {
    setScorecard((prev) => applyBallDeliveryToScorecard(prev, msg));
  }, []);

  const handleMatchStatus = useCallback((msg: WsMatchStatusMessage) => {
    setScorecard((prev) => applyMatchStatusToScorecard(prev, msg));
  }, []);

  const { wsStatus, lastSeq, lastError, reconnectAttempt, syncSeq } =
    useMatchSocket({
      matchId: selectedMatchId,
      initialSeq: scorecard?.latestSeq ?? 0,
      enabled: status === 'connected' && Boolean(selectedMatchId),
      onBallDelivery: handleBallDelivery,
      onMatchStatus: handleMatchStatus,
      onReconcileNeeded: (seq) => {
        void reconcileWithRest(seq);
      },
    });

  useEffect(() => {
    if (scorecard?.latestSeq !== undefined) {
      syncSeq(scorecard.latestSeq);
    }
  }, [scorecard?.latestSeq, syncSeq]);

  const handleManualSync = useCallback(() => {
    if (!selectedMatchId) {
      retry();
      return;
    }
    void reconcileWithRest(lastSeq);
  }, [selectedMatchId, reconcileWithRest, lastSeq, retry]);

  return (
    <div className="flex min-h-screen flex-col bg-[#f7f8fa] text-slate-900">
      <Navbar apiStatus={status} />

      <main
        id="main-content"
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10"
      >
        <section id="match-centre" aria-labelledby="match-centre-heading">
          {/* Heading */}
          <div className="mb-6 flex flex-col gap-3 border-b border-slate-200/90 pb-6 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="default">Module 05 Live Stream</Badge>
                <Badge variant="muted">
                  {scorecard ? `Match: ${scorecard.match.id}` : 'Awaiting Match'}
                </Badge>
              </div>
              <h1
                id="match-centre-heading"
                className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
              >
                Match Centre
              </h1>
              <p className="max-w-2xl text-sm leading-relaxed text-slate-600">
                Mobile-first real-time cricket match centre powered by Supabase
                PostgreSQL and live WebSocket delivery with sequence replay.
              </p>
            </div>
          </div>

          {/* API Checking */}
          {status === 'checking' ? (
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Checking backend availability...
              </p>
              <ScoreboardSkeleton />
            </div>
          ) : null}

          {/* API Disconnected */}
          {status === 'disconnected' ? (
            <ConnectionErrorState
              errorMessage={errorMessage}
              lastCheckedAt={lastCheckedAt}
              isRetrying={isRetrying}
              onRetry={retry}
            />
          ) : null}

          {/* API Connected: Loading Match / Error / Empty / Live Scoreboard */}
          {status === 'connected' && matchLoading ? (
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Loading live match scorecard...
              </p>
              <ScoreboardSkeleton />
            </div>
          ) : null}

          {status === 'connected' && !matchLoading && matchLoadError ? (
            <ConnectionErrorState
              errorMessage={matchLoadError}
              lastCheckedAt={lastCheckedAt}
              isRetrying={matchLoading}
              onRetry={retryLoadMatchData}
            />
          ) : null}

          {status === 'connected' &&
          !matchLoading &&
          !matchLoadError &&
          !scorecard ? (
            <MatchEmptyState
              lastCheckedAt={lastCheckedAt}
              onRefresh={retry}
              isRefreshing={isRetrying}
            />
          ) : null}

          {status === 'connected' &&
          !matchLoading &&
          !matchLoadError &&
          scorecard ? (
            <LiveScoreboardCard
              scorecard={scorecard}
              playersData={playersData}
              wsStatus={wsStatus}
              reconnectAttempt={reconnectAttempt}
              lastSeq={lastSeq}
              wsError={lastError}
              onRefresh={handleManualSync}
              isRefreshing={isRefreshingMatch}
            />
          ) : null}
        </section>
      </main>

      <footer className="border-t border-slate-200/90 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-2 px-4 py-5 text-xs text-slate-500 sm:flex-row sm:items-center sm:px-6">
          <p className="font-medium text-slate-600">
            Krikbuzz Live &mdash; Real-Time Match Centre
          </p>
          <p>
            API:{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700">
              /api/matches
            </code>{' '}
            &bull; Stream:{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700">
              /ws
            </code>
          </p>
        </div>
      </footer>
    </div>
  );
}
