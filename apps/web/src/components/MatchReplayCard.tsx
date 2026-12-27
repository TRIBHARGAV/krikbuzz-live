'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MatchReplayResponse } from '@krikbuzz/shared';
import {
  History,
  Pause,
  Play,
  RotateCcw,
  StepBack,
  StepForward,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError, fetchMatchReplay } from '@/lib/api';
import {
  getReplayIntervalMs,
  reconstructReplayScoreboard,
  type ReplaySpeed,
} from '@/lib/replayState';
import { cn } from '@/lib/utils';

interface MatchReplayCardProps {
  matchId: string;
}

const SPEED_OPTIONS: readonly ReplaySpeed[] = [1, 2, 4];

export function MatchReplayCard({ matchId }: MatchReplayCardProps) {
  const [replayData, setReplayData] = useState<MatchReplayResponse | null>(null);
  const [selectedCycleId, setSelectedCycleId] = useState<number | undefined>(
    undefined,
  );
  const [selectedInnings, setSelectedInnings] = useState<number | undefined>(
    undefined,
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [cursorIndex, setCursorIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<ReplaySpeed>(1);

  const loadReplay = useCallback(
    async (
      cycleId?: number,
      inningsNumber?: number,
      signal?: AbortSignal,
    ) => {
      setLoading(true);
      setError(null);
      setIsPlaying(false);

      try {
        const data = await fetchMatchReplay(
          matchId,
          { cycleId, inningsNumber },
          signal,
        );
        if (signal?.aborted) {
          return;
        }
        setReplayData(data);
        setSelectedCycleId(data.cycleId);
        setSelectedInnings(data.inningsNumber);
        setCursorIndex(data.balls.length > 0 ? 0 : -1);
      } catch (err) {
        if (signal?.aborted) {
          return;
        }
        const message =
          err instanceof ApiError || err instanceof Error
            ? err.message
            : 'Unable to load match replay.';
        setError(message);
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [matchId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchMatchReplay(matchId, {}, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) {
          return;
        }
        setReplayData(data);
        setSelectedCycleId(data.cycleId);
        setSelectedInnings(data.inningsNumber);
        setCursorIndex(data.balls.length > 0 ? 0 : -1);
      })
      .catch((err) => {
        if (controller.signal.aborted) {
          return;
        }
        const message =
          err instanceof ApiError || err instanceof Error
            ? err.message
            : 'Unable to load match replay.';
        setError(message);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [matchId]);

  const balls = useMemo(() => replayData?.balls ?? [], [replayData]);

  // Playback timer — stops automatically at the final persisted delivery.
  useEffect(() => {
    if (!isPlaying || balls.length === 0) {
      return;
    }

    const timer = setInterval(() => {
      setCursorIndex((prev) => {
        if (prev >= balls.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, getReplayIntervalMs(speed));

    return () => clearInterval(timer);
  }, [isPlaying, speed, balls.length]);

  const reconstructed = useMemo(
    () => reconstructReplayScoreboard(balls, cursorIndex),
    [balls, cursorIndex],
  );

  const activeCycleSummary = replayData?.availableCycles.find(
    (c) => c.cycleId === replayData.cycleId,
  );
  const availableInnings = activeCycleSummary?.innings ?? [];

  const handleCycleChange = (nextCycleId: number) => {
    setSelectedCycleId(nextCycleId);
    void loadReplay(nextCycleId, 1);
  };

  const handleInningsChange = (nextInnings: number) => {
    setSelectedInnings(nextInnings);
    void loadReplay(selectedCycleId, nextInnings);
  };

  const handlePlayPause = () => {
    if (balls.length === 0) {
      return;
    }
    if (!isPlaying && cursorIndex >= balls.length - 1) {
      setCursorIndex(0);
    }
    setIsPlaying((prev) => !prev);
  };

  const handlePrevBall = () => {
    setIsPlaying(false);
    setCursorIndex((prev) => Math.max(-1, prev - 1));
  };

  const handleNextBall = () => {
    setIsPlaying(false);
    setCursorIndex((prev) => Math.min(balls.length - 1, prev + 1));
  };

  const handleReset = () => {
    setIsPlaying(false);
    setCursorIndex(balls.length > 0 ? 0 : -1);
  };

  return (
    <section id="match-replay" aria-labelledby="match-replay-heading">
      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <History
                className="h-4 w-4 text-emerald-700"
                aria-hidden="true"
              />
              <CardTitle id="match-replay-heading">Match Replay</CardTitle>
              <Badge variant="muted">Isolated Playback</Badge>
            </div>
            <CardDescription className="mt-1">
              Replay persisted deliveries from the first ball without affecting
              the live scoreboard.
            </CardDescription>
          </div>

          {/* Cycle & Innings Selectors */}
          {replayData && replayData.availableCycles.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="replay-cycle-select">
                Simulation cycle
              </label>
              <select
                id="replay-cycle-select"
                aria-label="Simulation cycle"
                value={selectedCycleId ?? replayData.cycleId}
                onChange={(e) => handleCycleChange(Number(e.target.value))}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none"
              >
                {replayData.availableCycles.map((cycle) => (
                  <option key={cycle.cycleId} value={cycle.cycleId}>
                    Cycle {cycle.cycleId}
                  </option>
                ))}
              </select>

              <div
                className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5"
                role="group"
                aria-label="Innings selector"
              >
                {(availableInnings.length > 0
                  ? availableInnings.map((inn) => inn.inningsNumber)
                  : [1, 2]
                ).map((innNum) => {
                  const isActive =
                    (selectedInnings ?? replayData.inningsNumber) === innNum;
                  return (
                    <button
                      key={innNum}
                      type="button"
                      onClick={() => handleInningsChange(innNum)}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                        isActive
                          ? 'bg-white text-emerald-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900',
                      )}
                    >
                      Innings {innNum}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </CardHeader>

        <CardContent className="space-y-4">
          {loading ? (
            <div className="space-y-3" data-testid="replay-loading">
              <Skeleton className="h-20 w-full rounded-xl" />
              <Skeleton className="h-10 w-full rounded-xl" />
            </div>
          ) : null}

          {!loading && error ? (
            <div
              role="alert"
              className="flex flex-col items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 sm:flex-row sm:items-center"
            >
              <span>{error}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void loadReplay(selectedCycleId, selectedInnings)}
              >
                Retry
              </Button>
            </div>
          ) : null}

          {!loading && !error && balls.length === 0 ? (
            <div
              data-testid="replay-empty"
              className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-8 text-center text-sm text-slate-600"
            >
              No persisted deliveries found yet for Cycle{' '}
              {selectedCycleId ?? replayData?.cycleId ?? 1}, Innings{' '}
              {selectedInnings ?? replayData?.inningsNumber ?? 1}.
            </div>
          ) : null}

          {!loading && !error && balls.length > 0 ? (
            <div className="space-y-4">
              {/* Reconstructed Scoreboard Banner */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      {replayData?.innings
                        ? `${replayData.innings.battingTeam} vs ${replayData.innings.bowlingTeam}`
                        : `Innings ${replayData?.inningsNumber ?? 1}`}
                    </p>
                    <p
                      data-testid="replay-score"
                      className="mt-1 text-3xl font-bold tracking-tight text-slate-900"
                    >
                      {reconstructed.totalRuns}/{reconstructed.wickets}{' '}
                      <span className="text-base font-medium text-slate-500">
                        ({reconstructed.overs} ov)
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-3 text-xs text-slate-600">
                    <span>
                      CRR:{' '}
                      <strong className="text-slate-900">
                        {reconstructed.currentRunRate.toFixed(2)}
                      </strong>
                    </span>
                    <span>
                      Extras:{' '}
                      <strong className="text-slate-900">
                        {reconstructed.extras}
                      </strong>
                    </span>
                    <span>
                      4s/6s:{' '}
                      <strong className="text-slate-900">
                        {reconstructed.fours}/{reconstructed.sixes}
                      </strong>
                    </span>
                  </div>
                </div>

                {reconstructed.currentBall ? (
                  <div className="mt-3 border-t border-slate-200/80 pt-3 text-xs text-slate-700">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">
                        {reconstructed.currentBall.bowler} to{' '}
                        {reconstructed.currentBall.striker} (Non-striker:{' '}
                        {reconstructed.currentBall.nonStriker})
                      </span>
                      <Badge variant="default">
                        Seq #{reconstructed.currentBall.seq} &bull;{' '}
                        {reconstructed.currentBall.totalRuns} run(s)
                        {reconstructed.currentBall.wicket ? ' • WICKET' : ''}
                      </Badge>
                    </div>
                    <p className="mt-1.5 text-slate-600">
                      {reconstructed.currentBall.aiCommentary ??
                        reconstructed.currentBall.commentary}
                    </p>
                  </div>
                ) : (
                  <p className="mt-3 border-t border-slate-200/80 pt-3 text-xs text-slate-500">
                    Ready at start of innings (0.0 overs). Press Play or Next
                    Ball.
                  </p>
                )}
              </div>

              {/* Playback Controls */}
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={handlePlayPause}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="mr-1.5 h-3.5 w-3.5" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="mr-1.5 h-3.5 w-3.5" />
                        Play
                      </>
                    )}
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handlePrevBall}
                    disabled={cursorIndex <= -1}
                    aria-label="Previous Ball"
                  >
                    <StepBack className="mr-1 h-3.5 w-3.5" />
                    Prev
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleNextBall}
                    disabled={cursorIndex >= balls.length - 1}
                    aria-label="Next Ball"
                  >
                    Next
                    <StepForward className="ml-1 h-3.5 w-3.5" />
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleReset}
                    aria-label="Reset Replay"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </Button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                  <span
                    data-testid="replay-progress"
                    className="text-xs font-medium text-slate-600"
                  >
                    Ball {Math.max(0, cursorIndex + 1)} of {balls.length}
                  </span>

                  <div
                    className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5"
                    role="group"
                    aria-label="Playback speed"
                  >
                    {SPEED_OPTIONS.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setSpeed(opt)}
                        className={cn(
                          'rounded-md px-2 py-1 text-xs font-semibold transition-colors',
                          speed === opt
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-600 hover:text-slate-900',
                        )}
                      >
                        {opt}x
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Recent Replayed Balls */}
              {reconstructed.recentBalls.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {reconstructed.recentBalls.map((b) => (
                    <span
                      key={b.id}
                      className={cn(
                        'inline-flex h-7 min-w-7 items-center justify-center rounded-full border px-2 text-xs font-semibold',
                        b.wicket
                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                          : b.runsOffBat === 4 || b.runsOffBat === 6
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-slate-50 text-slate-700',
                      )}
                    >
                      {b.wicket
                        ? 'W'
                        : b.extraType === 'wide'
                          ? `${b.totalRuns}wd`
                          : b.extraType === 'no_ball'
                            ? `${b.totalRuns}nb`
                            : b.totalRuns}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </section>
  );
}
