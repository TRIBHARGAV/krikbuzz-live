'use client';

import type {
  BallRecord,
  MatchPlayersResponse,
  MatchScorecardResponse,
  MatchStatus,
} from '@krikbuzz/shared';
import { RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { WsStatusBadge } from '@/components/WsStatusBadge';
import type { WsConnectionStatus } from '@/hooks/useMatchSocket';
import { cn } from '@/lib/utils';

interface LiveScoreboardCardProps {
  scorecard: MatchScorecardResponse;
  playersData: MatchPlayersResponse | null;
  wsStatus: WsConnectionStatus;
  reconnectAttempt: number;
  lastSeq: number;
  wsError: string | null;
  onRefresh: () => void;
  isRefreshing: boolean;
}

function getMatchStatusBadge(status: MatchStatus) {
  switch (status) {
    case 'live':
      return <Badge variant="emerald">LIVE</Badge>;
    case 'innings_break':
      return <Badge variant="amber">INNINGS BREAK</Badge>;
    case 'completed':
      return <Badge variant="default">COMPLETED</Badge>;
    default:
      return <Badge variant="muted">SCHEDULED</Badge>;
  }
}

function formatBallChip(ball: BallRecord): {
  label: string;
  tone: 'wicket' | 'boundary' | 'extra' | 'normal';
} {
  if (ball.wicket) {
    return { label: 'W', tone: 'wicket' };
  }
  if (ball.extraType === 'wide') {
    return {
      label: ball.extras > 1 ? `${ball.extras}wd` : 'WD',
      tone: 'extra',
    };
  }
  if (ball.extraType === 'no_ball') {
    return {
      label: ball.runsOffBat > 0 ? `${ball.runsOffBat}nb` : 'NB',
      tone: 'extra',
    };
  }
  if (ball.extraType === 'bye') {
    return { label: `${ball.extras}b`, tone: 'extra' };
  }
  if (ball.extraType === 'leg_bye') {
    return { label: `${ball.extras}lb`, tone: 'extra' };
  }
  if (ball.runsOffBat === 4 || ball.runsOffBat === 6) {
    return { label: String(ball.runsOffBat), tone: 'boundary' };
  }
  return { label: String(ball.runsOffBat), tone: 'normal' };
}

export function LiveScoreboardCard({
  scorecard,
  playersData,
  wsStatus,
  reconnectAttempt,
  lastSeq,
  wsError,
  onRefresh,
  isRefreshing,
}: LiveScoreboardCardProps) {
  const { match, currentInnings, innings, recentBalls } = scorecard;

  const activeBatters =
    playersData?.players.filter(
      (p) =>
        p.team === currentInnings?.battingTeam &&
        (p.batting.ballsFaced > 0 || p.batting.isOut),
    ) ?? [];

  const activeBowlers =
    playersData?.players.filter(
      (p) =>
        p.team === currentInnings?.bowlingTeam &&
        (p.bowling.legalBalls > 0 || p.bowling.runsConceded > 0),
    ) ?? [];

  return (
    <div className="space-y-6" data-testid="live-scoreboard">
      {/* Main Scoreboard Card */}
      <Card className="overflow-hidden border-slate-200/90 bg-white">
        <div className="h-1 w-full bg-emerald-600" aria-hidden="true" />
        <CardHeader className="border-b border-slate-100 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {getMatchStatusBadge(scorecard.status)}
              <Badge variant="muted">
                Innings {scorecard.currentInningsNumber}
              </Badge>
              <WsStatusBadge
                status={wsStatus}
                reconnectAttempt={reconnectAttempt}
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-medium tabular-nums text-slate-500">
                Seq #{lastSeq}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={onRefresh}
                disabled={isRefreshing}
              >
                <RefreshCw
                  className={isRefreshing ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
                  aria-hidden="true"
                />
                <span>Sync</span>
              </Button>
            </div>
          </div>

          <CardTitle className="mt-2 text-lg font-bold text-slate-900 sm:text-xl">
            {match.title}
          </CardTitle>
        </CardHeader>

        <CardContent className="space-y-5 pt-5">
          {wsError ? (
            <div
              role="status"
              className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2 text-xs text-amber-900"
            >
              Stream notice: {wsError}
            </div>
          ) : null}

          {currentInnings ? (
            <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 sm:p-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                    Batting
                  </p>
                  <p className="text-lg font-bold text-slate-900 sm:text-xl">
                    {currentInnings.battingTeam}
                  </p>
                  <p className="text-xs text-slate-500">
                    vs {currentInnings.bowlingTeam} (Bowling)
                  </p>
                </div>

                <div className="flex items-baseline gap-4 sm:text-right">
                  <div>
                    <p
                      className="text-3xl font-extrabold tracking-tight tabular-nums text-slate-900 sm:text-4xl"
                      data-testid="score-total"
                    >
                      {currentInnings.totalRuns}/{currentInnings.wickets}
                    </p>
                    <p className="mt-0.5 text-xs font-medium tabular-nums text-slate-600">
                      Overs{' '}
                      <span className="font-semibold text-slate-900">
                        {currentInnings.overs}
                      </span>{' '}
                      &bull; CRR{' '}
                      <span className="font-semibold text-slate-900">
                        {currentInnings.currentRunRate.toFixed(2)}
                      </span>
                    </p>
                  </div>
                </div>
              </div>

              {innings.length > 1 ? (
                <div className="mt-4 grid gap-2 border-t border-slate-200/80 pt-3 sm:grid-cols-2">
                  {innings.map((inn) => (
                    <div
                      key={inn.id}
                      className={cn(
                        'flex items-center justify-between rounded-xl border px-3 py-2 text-xs',
                        inn.inningsNumber === scorecard.currentInningsNumber
                          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                          : 'border-slate-200/80 bg-white text-slate-600',
                      )}
                    >
                      <span className="font-medium">
                        Inn {inn.inningsNumber}: {inn.battingTeam}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {inn.totalRuns}/{inn.wickets} ({inn.overs})
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-slate-500">
              No innings data recorded for this match yet.
            </p>
          )}

          {/* Recent Ball-by-Ball Strip */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Recent Deliveries
              </h3>
              <span className="text-xs text-slate-500">
                {recentBalls.length > 0
                  ? `Showing latest ${recentBalls.length}`
                  : 'Awaiting first delivery'}
              </span>
            </div>

            {recentBalls.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {recentBalls.slice(0, 12).map((ball) => {
                  const chip = formatBallChip(ball);
                  return (
                    <span
                      key={ball.id}
                      title={`Seq ${ball.seq} (${ball.overNumber}.${ball.ballNumber}): ${ball.commentary}`}
                      className={cn(
                        'inline-flex h-8 min-w-8 items-center justify-center rounded-full border px-2 text-xs font-bold tabular-nums',
                        chip.tone === 'wicket' &&
                          'border-rose-300 bg-rose-50 text-rose-700',
                        chip.tone === 'boundary' &&
                          'border-emerald-300 bg-emerald-50 text-emerald-800',
                        chip.tone === 'extra' &&
                          'border-amber-300 bg-amber-50 text-amber-800',
                        chip.tone === 'normal' &&
                          'border-slate-200 bg-slate-50 text-slate-700',
                      )}
                    >
                      {chip.label}
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-3.5 py-3 text-xs text-slate-500">
                No deliveries have been bowled yet. Live balls will appear here
                automatically as soon as they are committed.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Ball-by-Ball Commentary Feed & Persisted Player Stats */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-slate-200/90 bg-white">
          <CardHeader className="border-b border-slate-100 pb-3">
            <CardTitle className="text-base text-slate-900">
              Ball-by-Ball Feed
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            {recentBalls.length > 0 ? (
              <ul className="divide-y divide-slate-100" data-testid="ball-feed">
                {recentBalls.slice(0, 10).map((ball) => {
                  const chip = formatBallChip(ball);
                  return (
                    <li
                      key={ball.id}
                      className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <span className="mt-0.5 w-12 shrink-0 text-xs font-semibold tabular-nums text-slate-500">
                        {ball.overNumber - 1}.{ball.ballNumber}
                      </span>
                      <span
                        className={cn(
                          'inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md border px-1.5 text-[11px] font-bold tabular-nums',
                          chip.tone === 'wicket' &&
                            'border-rose-300 bg-rose-50 text-rose-700',
                          chip.tone === 'boundary' &&
                            'border-emerald-300 bg-emerald-50 text-emerald-800',
                          chip.tone === 'extra' &&
                            'border-amber-300 bg-amber-50 text-amber-800',
                          chip.tone === 'normal' &&
                            'border-slate-200 bg-slate-50 text-slate-700',
                        )}
                      >
                        {chip.label}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-sm text-slate-800">
                          {ball.aiCommentary ? (
                            <>
                              <Badge
                                variant="emerald"
                                className="mr-1.5 px-1.5 py-0 text-[10px]"
                              >
                                AI
                              </Badge>
                              {ball.aiCommentary}
                            </>
                          ) : (
                            ball.commentary || `${ball.bowler} to ${ball.striker}`
                          )}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Seq #{ball.seq} &bull; {ball.striker} &bull;{' '}
                          {ball.bowler}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-slate-500">
                Waiting for deliveries to populate the feed.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="border-slate-200/90 bg-white">
          <CardHeader className="border-b border-slate-100 pb-3">
            <CardTitle className="text-base text-slate-900">
              Persisted Match Stats
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Batting ({currentInnings?.battingTeam ?? 'Batting Team'})
              </h4>
              {activeBatters.length > 0 ? (
                <div className="space-y-1.5">
                  {activeBatters.map((p) => (
                    <div
                      key={p.playerId}
                      className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-slate-800">
                        {p.name}{' '}
                        <span className="text-slate-400">
                          {p.batting.isOut ? '(out)' : '*'}
                        </span>
                      </span>
                      <span className="font-semibold tabular-nums text-slate-900">
                        {p.batting.runs} ({p.batting.ballsFaced}) &bull;{' '}
                        {p.batting.fours}x4 {p.batting.sixes}x6
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  No batting figures recorded yet.
                </p>
              )}
            </div>

            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Bowling ({currentInnings?.bowlingTeam ?? 'Bowling Team'})
              </h4>
              {activeBowlers.length > 0 ? (
                <div className="space-y-1.5">
                  {activeBowlers.map((p) => (
                    <div
                      key={p.playerId}
                      className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-slate-800">
                        {p.name}
                      </span>
                      <span className="font-semibold tabular-nums text-slate-900">
                        {p.bowling.overs} ov &bull; {p.bowling.runsConceded} R
                        &bull; {p.bowling.wickets} W
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  No bowling figures recorded yet.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
