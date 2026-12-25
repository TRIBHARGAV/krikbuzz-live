'use client';

import Link from 'next/link';
import { useState } from 'react';
import type {
  AuthUser,
  MatchPredictionStatsResponse,
  MatchScorecardResponse,
  PredictionBucket,
  PredictionRecord,
  WsPredictionOverScoredMessage,
} from '@krikbuzz/shared';
import { CheckCircle2, Lock, Target } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { getOverPredictionWindow } from '@/lib/matchState';
import { cn } from '@/lib/utils';

const BUCKET_OPTIONS: Array<{
  value: PredictionBucket;
  label: string;
  hint: string;
}> = [
  { value: '0-5', label: '0–5 Runs', hint: 'Quiet / tight over' },
  { value: '6-10', label: '6–10 Runs', hint: 'Balanced scoring' },
  { value: '11+', label: '11+ Runs', hint: 'Big / boundary over' },
];

interface OverPredictionsCardProps {
  scorecard: MatchScorecardResponse;
  user: AuthUser | null;
  myPredictions: PredictionRecord[];
  myPredictionsLoading: boolean;
  myPredictionsError: string | null;
  overStats: MatchPredictionStatsResponse | null;
  lastScoredEvent: WsPredictionOverScoredMessage | null;
  selectedOver: number | null;
  onSelectOver: (overNumber: number) => void;
  onSubmitPrediction: (
    inningsNumber: number,
    overNumber: number,
    bucket: PredictionBucket,
  ) => Promise<void>;
  isSubmitting: boolean;
  submitError: string | null;
  submitSuccess: string | null;
}

export function OverPredictionsCard({
  scorecard,
  user,
  myPredictions,
  myPredictionsLoading,
  myPredictionsError,
  overStats,
  lastScoredEvent,
  selectedOver,
  onSelectOver,
  onSubmitPrediction,
  isSubmitting,
  submitError,
  submitSuccess,
}: OverPredictionsCardProps) {
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');

  const windowInfo = getOverPredictionWindow(scorecard);
  const activeOver =
    selectedOver !== null && windowInfo.upcomingOvers.includes(selectedOver)
      ? selectedOver
      : (windowInfo.upcomingOvers[0] ?? windowInfo.currentOver);

  const existingPredictionForSelected = myPredictions.find(
    (p) =>
      p.inningsNumber === windowInfo.inningsNumber &&
      p.overNumber === activeOver,
  );

  const isSelectedOverLocked =
    windowInfo.isMatchClosed ||
    activeOver < windowInfo.currentOver ||
    (activeOver === windowInfo.currentOver && windowInfo.hasBallInCurrentOver);

  const totalEarnedPoints = myPredictions.reduce(
    (sum, item) => sum + item.points,
    0,
  );

  const canSubmit =
    Boolean(user) &&
    !isSelectedOverLocked &&
    !existingPredictionForSelected &&
    !isSubmitting;

  return (
    <section
      id="predictions"
      aria-labelledby="predictions-heading"
      className="grid gap-6 lg:grid-cols-2"
    >
      {/* Left: Submit Over Prediction */}
      <Card className="border-slate-200/90 bg-white">
        <CardHeader className="border-b border-slate-100 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle
              id="predictions-heading"
              className="flex items-center gap-2 text-lg"
            >
              <Target className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              Over Predictions
            </CardTitle>
            <Badge variant="muted">
              Innings {windowInfo.inningsNumber} &bull; Over{' '}
              {windowInfo.currentOver}
            </Badge>
          </div>
          <CardDescription>
            Predict runs per over before the first ball is bowled. Exact match:
            10 pts &bull; Adjacent bucket: 3 pts.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4 pt-5">
          {lastScoredEvent ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
              <span>
                Over {lastScoredEvent.overNumber} scored:{' '}
                <strong>{lastScoredEvent.actualRuns} runs</strong> (
                {lastScoredEvent.actualBucket}) &mdash;{' '}
                {lastScoredEvent.scoredCount} predictions settled.
              </span>
            </div>
          ) : null}

          {windowInfo.hasBallInCurrentOver && !windowInfo.isMatchClosed ? (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
              <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                Over {windowInfo.currentOver} is underway and locked. Select an
                upcoming over below.
              </span>
            </div>
          ) : null}

          {/* Upcoming Overs Selector */}
          {windowInfo.upcomingOvers.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Available Upcoming Overs
              </p>
              <div className="flex flex-wrap gap-2">
                {windowInfo.upcomingOvers.map((overNum) => {
                  const alreadyPredicted = myPredictions.some(
                    (p) =>
                      p.inningsNumber === windowInfo.inningsNumber &&
                      p.overNumber === overNum,
                  );
                  const isActive = overNum === activeOver;
                  return (
                    <button
                      key={overNum}
                      type="button"
                      onClick={() => onSelectOver(overNum)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600',
                        isActive
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                      )}
                    >
                      <span>Over {overNum}</span>
                      {alreadyPredicted ? (
                        <Badge variant="emerald" className="px-1.5 py-0 text-[10px]">
                          Picked
                        </Badge>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-600">
              Predictions are closed for this innings.
            </div>
          )}

          {/* Bucket Options */}
          <div className="grid grid-cols-3 gap-2.5">
            {BUCKET_OPTIONS.map((opt) => {
              const isSelected = selectedBucket === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={!user || isSelectedOverLocked || Boolean(existingPredictionForSelected)}
                  onClick={() => setSelectedBucket(opt.value)}
                  className={cn(
                    'flex flex-col items-start rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:cursor-not-allowed disabled:opacity-60',
                    isSelected
                      ? 'border-emerald-600 bg-emerald-50/90 text-emerald-950'
                      : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50',
                  )}
                >
                  <span className="text-sm font-bold">{opt.label}</span>
                  <span className="mt-0.5 text-[11px] text-slate-500">
                    {opt.hint}
                  </span>
                </button>
              );
            })}
          </div>

          {existingPredictionForSelected ? (
            <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
              <span>
                Your prediction for Over {activeOver}:{' '}
                <strong>{existingPredictionForSelected.bucket}</strong>
              </span>
              <Badge
                variant={
                  existingPredictionForSelected.status === 'scored'
                    ? 'emerald'
                    : 'muted'
                }
              >
                {existingPredictionForSelected.status === 'scored'
                  ? `Scored (${existingPredictionForSelected.points} pts)`
                  : 'Pending'}
              </Badge>
            </div>
          ) : null}

          {submitError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800"
            >
              {submitError}
            </div>
          ) : null}

          {submitSuccess ? (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900"
            >
              {submitSuccess}
            </div>
          ) : null}

          {!user ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-700">
              <span>Sign in as a fan to submit over predictions.</span>
              <div className="flex items-center gap-2">
                <Link
                  href="/login"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-100"
                >
                  Sign in
                </Link>
                <Link
                  href="/signup"
                  className="rounded-lg bg-emerald-700 px-2.5 py-1 font-semibold text-white hover:bg-emerald-800"
                >
                  Sign up
                </Link>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              className="w-full"
              disabled={!canSubmit}
              onClick={() =>
                void onSubmitPrediction(
                  windowInfo.inningsNumber,
                  activeOver,
                  selectedBucket,
                )
              }
            >
              {isSelectedOverLocked
                ? `Over ${activeOver} Locked`
                : existingPredictionForSelected
                  ? `Submitted for Over ${activeOver}`
                  : isSubmitting
                    ? 'Submitting prediction...'
                    : `Predict ${selectedBucket} for Over ${activeOver}`}
            </Button>
          )}

          {overStats ? (
            <div className="border-t border-slate-100 pt-3">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Over {activeOver} Crowd Split ({overStats.totalPredictions} picks)
              </p>
              <div className="grid grid-cols-3 gap-2 text-xs">
                {overStats.buckets.map((b) => (
                  <div
                    key={b.bucket}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-center"
                  >
                    <span className="font-semibold text-slate-800">
                      {b.bucket}
                    </span>
                    <span className="ml-1.5 text-slate-500">({b.count})</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Right: My Predictions */}
      <Card className="border-slate-200/90 bg-white">
        <CardHeader className="border-b border-slate-100 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-lg">My Predictions</CardTitle>
            <Badge variant="emerald">
              Total Earned: {totalEarnedPoints} pts
            </Badge>
          </div>
          <CardDescription>
            Your submitted over predictions, live scoring status, and points.
          </CardDescription>
        </CardHeader>

        <CardContent className="pt-4">
          {!user ? (
            <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
              Sign in to view your prediction history and earned points.
            </p>
          ) : myPredictionsLoading ? (
            <div className="space-y-2" data-testid="my-predictions-loading">
              <div className="h-10 animate-pulse rounded-lg bg-slate-100" />
              <div className="h-10 animate-pulse rounded-lg bg-slate-100" />
            </div>
          ) : myPredictionsError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800"
            >
              {myPredictionsError}
            </div>
          ) : myPredictions.length === 0 ? (
            <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
              You have not submitted any predictions for this match yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="py-2 pr-3 font-semibold">Over</th>
                    <th className="py-2 pr-3 font-semibold">Pick</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 text-right font-semibold">Points</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {myPredictions.map((pred) => (
                    <tr key={pred.id}>
                      <td className="py-2.5 pr-3 font-medium text-slate-900">
                        Inn {pred.inningsNumber} &bull; Ov {pred.overNumber}
                      </td>
                      <td className="py-2.5 pr-3 font-semibold text-slate-800">
                        {pred.bucket}
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge
                          variant={
                            pred.status === 'scored' ? 'emerald' : 'muted'
                          }
                        >
                          {pred.status === 'scored' ? 'Scored' : 'Pending'}
                        </Badge>
                      </td>
                      <td className="py-2.5 text-right font-mono font-semibold text-slate-900">
                        {pred.points}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
