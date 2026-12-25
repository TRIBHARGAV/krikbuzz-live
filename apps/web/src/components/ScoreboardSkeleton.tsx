import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

interface ScoreboardSkeletonProps {
  label?: string;
}

export function ScoreboardSkeleton({
  label = 'Loading scoreboard layout...',
}: ScoreboardSkeletonProps) {
  return (
    <Card
      aria-busy="true"
      aria-label={label}
      data-testid="scoreboard-skeleton"
      className="border-slate-200/90 bg-white"
    >
      <CardHeader className="border-b border-slate-100 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Skeleton className="h-5 w-20 rounded-full" />
            <Skeleton className="h-4 w-36" />
          </div>
          <Skeleton className="h-4 w-28" />
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-5">
        {/* Team Rows */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200/70 bg-slate-50/70 p-3.5">
            <div className="flex items-center gap-3">
              <Skeleton className="h-9 w-9 rounded-lg" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-3 w-20" />
              </div>
            </div>
            <div className="space-y-1.5 text-right">
              <Skeleton className="ml-auto h-6 w-20" />
              <Skeleton className="ml-auto h-3 w-14" />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200/70 bg-slate-50/70 p-3.5">
            <div className="flex items-center gap-3">
              <Skeleton className="h-9 w-9 rounded-lg" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-24" />
              </div>
            </div>
            <div className="space-y-1.5 text-right">
              <Skeleton className="ml-auto h-6 w-16" />
              <Skeleton className="ml-auto h-3 w-12" />
            </div>
          </div>
        </div>

        {/* Over / Ball-by-Ball Slot */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <Skeleton className="h-4 w-44" />
          <div className="flex items-center gap-2">
            <Skeleton className="h-7 w-7 rounded-full" />
            <Skeleton className="h-7 w-7 rounded-full" />
            <Skeleton className="h-7 w-7 rounded-full" />
            <Skeleton className="h-7 w-7 rounded-full" />
            <Skeleton className="h-7 w-7 rounded-full" />
            <Skeleton className="h-7 w-7 rounded-full" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
