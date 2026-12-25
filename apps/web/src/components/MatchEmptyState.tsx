import { CalendarClock, Radio, RefreshCw, ShieldCheck } from 'lucide-react';
import { ScoreboardSkeleton } from '@/components/ScoreboardSkeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface MatchEmptyStateProps {
  lastCheckedAt: string | null;
  onRefresh: () => void;
  isRefreshing: boolean;
}

export function MatchEmptyState({
  lastCheckedAt,
  onRefresh,
  isRefreshing,
}: MatchEmptyStateProps) {
  return (
    <div className="space-y-6" data-testid="match-empty-state">
      <Card className="overflow-hidden border-slate-200/90 bg-white">
        <div className="h-1 w-full bg-emerald-600/85" aria-hidden="true" />
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="emerald">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  API Healthy (200 OK)
                </Badge>
                <Badge variant="muted">
                  <Radio className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  Match Feed: Idle (Module 01)
                </Badge>
              </div>
              <CardTitle className="text-xl text-slate-900">
                No active matches right now
              </CardTitle>
              <CardDescription className="max-w-2xl text-slate-600">
                The Krikbuzz Live backend API is connected and responding normally.
                No live match is running because the continuous ball-by-ball
                simulator and WebSocket feed will be introduced in upcoming modules.
              </CardDescription>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={onRefresh}
              disabled={isRefreshing}
            >
              <RefreshCw
                className={isRefreshing ? 'h-4 w-4 animate-spin' : 'h-4 w-4'}
                aria-hidden="true"
              />
              <span>Re-check API</span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="border-t border-slate-100 bg-slate-50/60 pt-4">
          <div className="grid gap-3 text-xs text-slate-600 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
              <p className="font-medium text-slate-500">API Connectivity</p>
              <p className="mt-1 font-semibold text-emerald-700">
                Connected via /api/health
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
              <p className="font-medium text-slate-500">Match Connectivity</p>
              <p className="mt-1 font-semibold text-slate-800">
                Simulator not enabled yet
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
              <p className="font-medium text-slate-500">Last Health Check</p>
              <p className="mt-1 flex items-center gap-1.5 font-semibold tabular-nums text-slate-800">
                <CalendarClock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <span>{lastCheckedAt ?? 'Just now'}</span>
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Scoreboard Shell Preview (Skeleton without fake scores) */}
      <section aria-labelledby="scoreboard-slot-heading" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3
            id="scoreboard-slot-heading"
            className="text-xs font-semibold uppercase tracking-wider text-slate-500"
          >
            Scoreboard Slot Preview (Awaiting Live Match Data)
          </h3>
          <span className="text-xs font-medium text-slate-500">Module 02+</span>
        </div>
        <ScoreboardSkeleton label="Upcoming scoreboard layout skeleton awaiting live match module" />
      </section>
    </div>
  );
}
