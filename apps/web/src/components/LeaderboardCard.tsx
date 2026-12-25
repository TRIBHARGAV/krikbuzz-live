'use client';

import type { MatchLeaderboardResponse } from '@krikbuzz/shared';
import { ChevronLeft, ChevronRight, RefreshCw, Trophy } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface LeaderboardCardProps {
  leaderboardData: MatchLeaderboardResponse | null;
  currentUserId: string | null;
  loading: boolean;
  error: string | null;
  onPageChange: (nextOffset: number) => void;
  onRefresh: () => void;
}

export function LeaderboardCard({
  leaderboardData,
  currentUserId,
  loading,
  error,
  onPageChange,
  onRefresh,
}: LeaderboardCardProps) {
  const entries = leaderboardData?.leaderboard ?? [];
  const pagination = leaderboardData?.pagination;
  const currentOffset = pagination?.offset ?? 0;
  const limit = pagination?.limit ?? 10;
  const hasPrev = currentOffset > 0;
  const hasNext = Boolean(pagination?.hasMore);

  return (
    <section id="leaderboard" aria-labelledby="leaderboard-heading">
      <Card className="border-slate-200/90 bg-white">
        <CardHeader className="border-b border-slate-100 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle
                id="leaderboard-heading"
                className="flex items-center gap-2 text-lg"
              >
                <Trophy
                  className="h-5 w-5 text-emerald-700"
                  aria-hidden="true"
                />
                Match Leaderboard
              </CardTitle>
              <CardDescription className="mt-1">
                Live rankings updated automatically after each over is scored.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              {pagination ? (
                <Badge variant="muted">
                  {pagination.totalEntries} fan
                  {pagination.totalEntries === 1 ? '' : 's'}
                </Badge>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRefresh}
                disabled={loading}
              >
                <RefreshCw
                  className={cn('h-3.5 w-3.5', loading && 'animate-spin')}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-4">
          {loading && !leaderboardData ? (
            <div className="space-y-2" data-testid="leaderboard-loading">
              <div className="h-10 animate-pulse rounded-lg bg-slate-100" />
              <div className="h-10 animate-pulse rounded-lg bg-slate-100" />
              <div className="h-10 animate-pulse rounded-lg bg-slate-100" />
            </div>
          ) : error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800"
            >
              <span>{error}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRefresh}
              >
                Retry
              </Button>
            </div>
          ) : entries.length === 0 ? (
            <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
              No predictions have been ranked for this match yet.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-3 font-semibold">Rank</th>
                      <th className="py-2 pr-3 font-semibold">Fan</th>
                      <th className="py-2 pr-3 text-right font-semibold">
                        Scored
                      </th>
                      <th className="py-2 pr-3 text-right font-semibold">
                        Picks
                      </th>
                      <th className="py-2 text-right font-semibold">Points</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {entries.map((entry) => {
                      const isCurrentUser =
                        currentUserId !== null && entry.userId === currentUserId;
                      return (
                        <tr
                          key={entry.userId}
                          data-testid={
                            isCurrentUser
                              ? 'leaderboard-current-user-row'
                              : undefined
                          }
                          className={cn(
                            isCurrentUser ? 'bg-emerald-50/80' : undefined,
                          )}
                        >
                          <td className="py-2.5 pr-3 font-mono font-bold text-slate-900">
                            #{entry.rank}
                          </td>
                          <td className="py-2.5 pr-3 font-medium text-slate-900">
                            <span>{entry.name}</span>
                            {isCurrentUser ? (
                              <Badge
                                variant="emerald"
                                className="ml-2 px-1.5 py-0 text-[10px]"
                              >
                                You
                              </Badge>
                            ) : null}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono text-slate-600">
                            {entry.scoredPredictionsCount}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono text-slate-600">
                            {entry.predictionsCount}
                          </td>
                          <td className="py-2.5 text-right font-mono font-bold text-slate-900">
                            {entry.totalPoints}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {pagination && (hasPrev || hasNext) ? (
                <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
                  <span>
                    Showing {currentOffset + 1}&ndash;
                    {currentOffset + entries.length} of{' '}
                    {pagination.totalEntries}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!hasPrev || loading}
                      onClick={() =>
                        onPageChange(Math.max(0, currentOffset - limit))
                      }
                    >
                      <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Previous</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!hasNext || loading}
                      onClick={() => onPageChange(currentOffset + limit)}
                    >
                      <span>Next</span>
                      <ChevronRight
                        className="h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
