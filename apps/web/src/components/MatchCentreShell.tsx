'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import type {
  ChatMessageRecord,
  MatchLeaderboardResponse,
  MatchPlayersResponse,
  MatchPredictionStatsResponse,
  MatchScorecardResponse,
  PredictionBucket,
  PredictionRecord,
  WsBallCommentaryMessage,
  WsBallDeliveryMessage,
  WsChatMessage,
  WsMatchStatusMessage,
  WsPredictionOverScoredMessage,
} from '@krikbuzz/shared';
import {
  formatAskMatchError,
} from '@/components/AskMatchCard';
import { useAuthSession } from '@/components/AuthProvider';
import { ConnectionErrorState } from '@/components/ConnectionErrorState';
import {
  formatChatSubmissionError,
} from '@/components/FanChatCard';
import { LiveScoreboardCard } from '@/components/LiveScoreboardCard';
import { MatchEmptyState } from '@/components/MatchEmptyState';
import { Navbar } from '@/components/Navbar';
import { OverPredictionsCard } from '@/components/OverPredictionsCard';
import { ScoreboardSkeleton } from '@/components/ScoreboardSkeleton';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

const MatchReplayCard = dynamic(
  () => import('@/components/MatchReplayCard').then((m) => m.MatchReplayCard),
  { ssr: false, loading: () => <Skeleton className="h-44 w-full rounded-2xl" /> },
);
const LeaderboardCard = dynamic(
  () => import('@/components/LeaderboardCard').then((m) => m.LeaderboardCard),
  { ssr: false, loading: () => <Skeleton className="h-44 w-full rounded-2xl" /> },
);
const FanChatCard = dynamic(
  () => import('@/components/FanChatCard').then((m) => m.FanChatCard),
  { ssr: false, loading: () => <Skeleton className="h-44 w-full rounded-2xl" /> },
);
const AskMatchCard = dynamic(
  () => import('@/components/AskMatchCard').then((m) => m.AskMatchCard),
  { ssr: false, loading: () => <Skeleton className="h-44 w-full rounded-2xl" /> },
);
import { useBackendHealth } from '@/hooks/useBackendHealth';
import { useMatchSocket } from '@/hooks/useMatchSocket';
import {
  ApiError,
  askMatchApi,
  fetchMatchBallsSince,
  fetchMatchChatMessages,
  fetchMatches,
  fetchMatchLeaderboard,
  fetchMatchPlayers,
  fetchMatchPredictionStats,
  fetchMatchScorecard,
  fetchMyPredictions,
  postMatchChatMessageApi,
  submitPredictionApi,
} from '@/lib/api';
import {
  applyBallCommentaryToScorecard,
  applyBallDeliveryToScorecard,
  applyMatchStatusToScorecard,
  getOverPredictionWindow,
  mergeChatMessages,
  mergeMissedBallsIntoScorecard,
} from '@/lib/matchState';

const LEADERBOARD_PAGE_SIZE = 10;
const CHAT_PAGE_SIZE = 30;

export function MatchCentreShell() {
  const { status, errorMessage, lastCheckedAt, isRetrying, retry } =
    useBackendHealth();
  const { user, token, handleUnauthorized, sessionNotice } = useAuthSession();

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

  // Prediction & Leaderboard state
  const [selectedOver, setSelectedOver] = useState<number | null>(null);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [myPredictionsLoading, setMyPredictionsLoading] = useState(false);
  const [myPredictionsError, setMyPredictionsError] = useState<string | null>(
    null,
  );
  const [overStats, setOverStats] =
    useState<MatchPredictionStatsResponse | null>(null);
  const [isSubmittingPrediction, setIsSubmittingPrediction] = useState(false);
  const [submitPredictionError, setSubmitPredictionError] = useState<
    string | null
  >(null);
  const [submitPredictionSuccess, setSubmitPredictionSuccess] = useState<
    string | null
  >(null);

  const [leaderboardData, setLeaderboardData] =
    useState<MatchLeaderboardResponse | null>(null);
  const [leaderboardOffset, setLeaderboardOffset] = useState(0);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [lastScoredEvent, setLastScoredEvent] =
    useState<WsPredictionOverScoredMessage | null>(null);

  // Fan Chat state
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [chatNextCursor, setChatNextCursor] = useState<string | null>(null);
  const [chatHasMore, setChatHasMore] = useState(false);
  const [chatLoaded, setChatLoaded] = useState(false);
  const [chatLoadingOlder, setChatLoadingOlder] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [isSendingChat, setIsSendingChat] = useState(false);
  const [chatSubmitError, setChatSubmitError] = useState<string | null>(null);

  // Ask the Match state
  const [isAskingMatch, setIsAskingMatch] = useState(false);
  const [askMatchAnswer, setAskMatchAnswer] = useState<string | null>(null);
  const [askMatchLastQuestion, setAskMatchLastQuestion] = useState<
    string | null
  >(null);
  const [askMatchError, setAskMatchError] = useState<string | null>(null);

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

  const loadLeaderboard = useCallback(
    async (matchId: string, offset: number, signal?: AbortSignal) => {
      setLeaderboardLoading(true);
      setLeaderboardError(null);
      try {
        const data = await fetchMatchLeaderboard(
          matchId,
          { limit: LEADERBOARD_PAGE_SIZE, offset },
          signal,
        );
        if (signal?.aborted) {
          return;
        }
        setLeaderboardData(data);
      } catch (err) {
        if (signal?.aborted) {
          return;
        }
        setLeaderboardError(
          err instanceof Error ? err.message : 'Unable to load leaderboard',
        );
      } finally {
        if (!signal?.aborted) {
          setLeaderboardLoading(false);
        }
      }
    },
    [],
  );

  const loadMyPredictions = useCallback(
    async (matchId: string, authToken: string, signal?: AbortSignal) => {
      setMyPredictionsLoading(true);
      setMyPredictionsError(null);
      try {
        const res = await fetchMyPredictions(matchId, authToken, signal);
        if (signal?.aborted) {
          return;
        }
        setMyPredictions(res.predictions);
      } catch (err) {
        if (signal?.aborted) {
          return;
        }
        if (err instanceof ApiError && err.status === 401) {
          handleUnauthorized();
          setMyPredictions([]);
          return;
        }
        setMyPredictionsError(
          err instanceof Error
            ? err.message
            : 'Unable to load your predictions',
        );
      } finally {
        if (!signal?.aborted) {
          setMyPredictionsLoading(false);
        }
      }
    },
    [handleUnauthorized],
  );

  const loadOverStats = useCallback(
    async (
      matchId: string,
      inningsNumber: number,
      overNumber: number,
      signal?: AbortSignal,
    ) => {
      try {
        const stats = await fetchMatchPredictionStats(
          matchId,
          { inningsNumber, overNumber },
          signal,
        );
        if (!signal?.aborted) {
          setOverStats(stats);
        }
      } catch {
        // Crowd stats are supplementary; keep existing stats on transient error.
      }
    },
    [],
  );

  // Load leaderboard whenever match or pagination offset changes
  useEffect(() => {
    if (status !== 'connected' || !selectedMatchId) {
      return;
    }
    const matchId = selectedMatchId;
    const controller = new AbortController();

    async function fetchLeaderboardEffect(): Promise<void> {
      try {
        const data = await fetchMatchLeaderboard(
          matchId,
          { limit: LEADERBOARD_PAGE_SIZE, offset: leaderboardOffset },
          controller.signal,
        );
        if (controller.signal.aborted) {
          return;
        }
        setLeaderboardData(data);
        setLeaderboardError(null);
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        setLeaderboardError(
          err instanceof Error ? err.message : 'Unable to load leaderboard',
        );
      }
    }

    void fetchLeaderboardEffect();
    return () => {
      controller.abort();
    };
  }, [status, selectedMatchId, leaderboardOffset]);

  // Load user's predictions when signed in & match is active
  useEffect(() => {
    if (status !== 'connected' || !selectedMatchId || !token) {
      return;
    }
    const matchId = selectedMatchId;
    const authToken = token;
    const controller = new AbortController();

    async function fetchMyPredictionsEffect(): Promise<void> {
      try {
        const res = await fetchMyPredictions(
          matchId,
          authToken,
          controller.signal,
        );
        if (controller.signal.aborted) {
          return;
        }
        setMyPredictions(res.predictions);
        setMyPredictionsError(null);
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiError && err.status === 401) {
          handleUnauthorized();
          setMyPredictions([]);
          return;
        }
        setMyPredictionsError(
          err instanceof Error
            ? err.message
            : 'Unable to load your predictions',
        );
      }
    }

    void fetchMyPredictionsEffect();
    return () => {
      controller.abort();
    };
  }, [status, selectedMatchId, token, handleUnauthorized]);

  const effectiveInnings = scorecard?.currentInningsNumber ?? 1;
  const effectiveOver = scorecard
    ? (() => {
        const win = getOverPredictionWindow(scorecard);
        return selectedOver !== null && win.upcomingOvers.includes(selectedOver)
          ? selectedOver
          : (win.upcomingOvers[0] ?? win.currentOver);
      })()
    : null;

  // Load crowd stats for the selected over
  useEffect(() => {
    if (status !== 'connected' || !selectedMatchId || effectiveOver === null) {
      return;
    }
    const matchId = selectedMatchId;
    const overNum = effectiveOver;
    const controller = new AbortController();

    async function fetchOverStatsEffect(): Promise<void> {
      try {
        const stats = await fetchMatchPredictionStats(
          matchId,
          { inningsNumber: effectiveInnings, overNumber: overNum },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setOverStats(stats);
        }
      } catch {
        // Crowd stats are supplementary; keep existing stats on transient error.
      }
    }

    void fetchOverStatsEffect();
    return () => {
      controller.abort();
    };
  }, [status, selectedMatchId, effectiveInnings, effectiveOver]);

  // Load initial Fan Chat history when match becomes active
  useEffect(() => {
    if (status !== 'connected' || !selectedMatchId) {
      return;
    }
    const matchId = selectedMatchId;
    const controller = new AbortController();

    async function fetchInitialChatEffect(): Promise<void> {
      try {
        const res = await fetchMatchChatMessages(
          matchId,
          { limit: CHAT_PAGE_SIZE },
          controller.signal,
        );
        if (controller.signal.aborted) {
          return;
        }
        setChatMessages((prev) => mergeChatMessages(prev, res.messages));
        setChatNextCursor(res.pagination.nextCursor);
        setChatHasMore(res.pagination.hasMore);
        setChatError(null);
        setChatLoaded(true);
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        setChatError(
          err instanceof Error ? err.message : 'Unable to load fan chat',
        );
        setChatLoaded(true);
      }
    }

    void fetchInitialChatEffect();
    return () => {
      controller.abort();
    };
  }, [status, selectedMatchId]);

  const chatLoading = status === 'connected' && Boolean(selectedMatchId) && !chatLoaded && !chatError;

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
        const [card, missed, players, latestChat] = await Promise.all([
          fetchMatchScorecard(selectedMatchId),
          fetchMatchBallsSince(selectedMatchId, sinceSeq),
          fetchMatchPlayers(selectedMatchId),
          fetchMatchChatMessages(selectedMatchId, { limit: CHAT_PAGE_SIZE }),
        ]);
        const merged = mergeMissedBallsIntoScorecard(card, missed.balls);
        setScorecard(merged);
        setPlayersData(players);
        setChatMessages((prev) => mergeChatMessages(prev, latestChat.messages));

        await loadLeaderboard(selectedMatchId, leaderboardOffset);
        if (token) {
          await loadMyPredictions(selectedMatchId, token);
        }
      } catch {
        // Keep current UI state if a background reconciliation fails transiently.
      } finally {
        setIsRefreshingMatch(false);
      }
    },
    [selectedMatchId, leaderboardOffset, token, loadLeaderboard, loadMyPredictions],
  );

  const handleBallDelivery = useCallback((msg: WsBallDeliveryMessage) => {
    setScorecard((prev) => applyBallDeliveryToScorecard(prev, msg));
  }, []);

  const handleMatchStatus = useCallback((msg: WsMatchStatusMessage) => {
    setScorecard((prev) => applyMatchStatusToScorecard(prev, msg));
  }, []);

  const handlePredictionOverScored = useCallback(
    (msg: WsPredictionOverScoredMessage) => {
      setLastScoredEvent(msg);
      if (!selectedMatchId) {
        return;
      }
      void loadLeaderboard(selectedMatchId, leaderboardOffset);
      if (token) {
        void loadMyPredictions(selectedMatchId, token);
      }
    },
    [selectedMatchId, leaderboardOffset, token, loadLeaderboard, loadMyPredictions],
  );

  const handleChatMessage = useCallback((msg: WsChatMessage) => {
    setChatMessages((prev) => mergeChatMessages(prev, [msg.message]));
  }, []);

  const handleBallCommentary = useCallback((msg: WsBallCommentaryMessage) => {
    setScorecard((prev) => applyBallCommentaryToScorecard(prev, msg));
  }, []);

  const { wsStatus, lastSeq, lastError, reconnectAttempt, syncSeq } =
    useMatchSocket({
      matchId: selectedMatchId,
      initialSeq: scorecard?.latestSeq ?? 0,
      enabled: status === 'connected' && Boolean(selectedMatchId),
      onBallDelivery: handleBallDelivery,
      onBallCommentary: handleBallCommentary,
      onMatchStatus: handleMatchStatus,
      onPredictionOverScored: handlePredictionOverScored,
      onChatMessage: handleChatMessage,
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

  const handleSubmitPrediction = useCallback(
    async (
      inningsNumber: number,
      overNumber: number,
      bucket: PredictionBucket,
    ) => {
      if (!selectedMatchId || !token) {
        return;
      }
      setSubmitPredictionError(null);
      setSubmitPredictionSuccess(null);
      setIsSubmittingPrediction(true);

      try {
        const res = await submitPredictionApi(
          {
            matchId: selectedMatchId,
            inningsNumber,
            overNumber,
            bucket,
          },
          token,
        );
        setMyPredictions((prev) => [...prev, res.prediction]);
        setSubmitPredictionSuccess(
          `Locked in ${bucket} for Over ${overNumber}!`,
        );
        void loadOverStats(selectedMatchId, inningsNumber, overNumber);
        void loadLeaderboard(selectedMatchId, leaderboardOffset);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleUnauthorized();
          return;
        }
        setSubmitPredictionError(
          err instanceof Error
            ? err.message
            : 'Unable to submit prediction right now.',
        );
      } finally {
        setIsSubmittingPrediction(false);
      }
    },
    [
      selectedMatchId,
      token,
      handleUnauthorized,
      loadOverStats,
      loadLeaderboard,
      leaderboardOffset,
    ],
  );

  const handleRefreshChat = useCallback(async () => {
    if (!selectedMatchId) {
      return;
    }
    setChatError(null);
    try {
      const res = await fetchMatchChatMessages(selectedMatchId, {
        limit: CHAT_PAGE_SIZE,
      });
      setChatMessages((prev) => mergeChatMessages(prev, res.messages));
      setChatNextCursor(res.pagination.nextCursor);
      setChatHasMore(res.pagination.hasMore);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Unable to refresh fan chat',
      );
    }
  }, [selectedMatchId]);

  const handleLoadOlderChat = useCallback(async () => {
    if (!selectedMatchId || !chatNextCursor || chatLoadingOlder) {
      return;
    }
    setChatLoadingOlder(true);
    try {
      const res = await fetchMatchChatMessages(selectedMatchId, {
        limit: CHAT_PAGE_SIZE,
        before: chatNextCursor,
      });
      setChatMessages((prev) => mergeChatMessages(prev, res.messages));
      setChatNextCursor(res.pagination.nextCursor);
      setChatHasMore(res.pagination.hasMore);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Unable to load older messages',
      );
    } finally {
      setChatLoadingOlder(false);
    }
  }, [selectedMatchId, chatNextCursor, chatLoadingOlder]);

  const handleSendChatMessage = useCallback(
    async (text: string): Promise<boolean> => {
      if (!selectedMatchId || !token) {
        return false;
      }
      setChatSubmitError(null);
      setIsSendingChat(true);
      try {
        const res = await postMatchChatMessageApi(
          selectedMatchId,
          { text },
          token,
        );
        setChatMessages((prev) => mergeChatMessages(prev, [res.message]));
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleUnauthorized();
          return false;
        }
        setChatSubmitError(formatChatSubmissionError(err));
        return false;
      } finally {
        setIsSendingChat(false);
      }
    },
    [selectedMatchId, token, handleUnauthorized],
  );

  const handleAskMatch = useCallback(
    async (question: string): Promise<string | null> => {
      if (!selectedMatchId || !token) {
        return null;
      }
      setAskMatchError(null);
      setIsAskingMatch(true);
      try {
        const res = await askMatchApi(selectedMatchId, { question }, token);
        setAskMatchAnswer(res.answer);
        setAskMatchLastQuestion(question);
        return res.answer;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleUnauthorized();
          return null;
        }
        setAskMatchError(formatAskMatchError(err));
        return null;
      } finally {
        setIsAskingMatch(false);
      }
    },
    [selectedMatchId, token, handleUnauthorized],
  );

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
                <Badge variant="default">Module 06 Live Centre</Badge>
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
                PostgreSQL, live WebSocket delivery, over predictions, and live
                leaderboard rankings.
              </p>
            </div>
          </div>

          {sessionNotice ? (
            <div
              role="status"
              className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              {sessionNotice}
            </div>
          ) : null}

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
            <div className="space-y-8">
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

              <MatchReplayCard matchId={scorecard.match.id} />

              <OverPredictionsCard
                scorecard={scorecard}
                user={user}
                myPredictions={token ? myPredictions : []}
                myPredictionsLoading={myPredictionsLoading}
                myPredictionsError={myPredictionsError}
                overStats={overStats}
                lastScoredEvent={lastScoredEvent}
                selectedOver={selectedOver}
                onSelectOver={(over) => {
                  setSelectedOver(over);
                  setSubmitPredictionError(null);
                  setSubmitPredictionSuccess(null);
                }}
                onSubmitPrediction={handleSubmitPrediction}
                isSubmitting={isSubmittingPrediction}
                submitError={submitPredictionError}
                submitSuccess={submitPredictionSuccess}
              />

              <LeaderboardCard
                leaderboardData={leaderboardData}
                currentUserId={user?.id ?? null}
                loading={leaderboardLoading}
                error={leaderboardError}
                onPageChange={(nextOffset) => setLeaderboardOffset(nextOffset)}
                onRefresh={() => {
                  if (selectedMatchId) {
                    void loadLeaderboard(selectedMatchId, leaderboardOffset);
                  }
                }}
              />

              <FanChatCard
                messages={chatMessages}
                currentUser={user}
                wsStatus={wsStatus}
                reconnectAttempt={reconnectAttempt}
                loading={chatLoading}
                loadingOlder={chatLoadingOlder}
                error={chatError}
                hasMore={chatHasMore}
                isSubmitting={isSendingChat}
                submitError={chatSubmitError}
                onLoadOlder={handleLoadOlderChat}
                onRefresh={() => {
                  void handleRefreshChat();
                }}
                onSendMessage={handleSendChatMessage}
                onClearSubmitError={() => setChatSubmitError(null)}
              />

              <AskMatchCard
                currentUser={user}
                onAskQuestion={handleAskMatch}
                isAsking={isAskingMatch}
                answer={askMatchAnswer}
                lastQuestion={askMatchLastQuestion}
                error={askMatchError}
              />
            </div>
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
