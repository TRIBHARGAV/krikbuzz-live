'use client';

import { ConnectionErrorState } from '@/components/ConnectionErrorState';
import { MatchEmptyState } from '@/components/MatchEmptyState';
import { Navbar } from '@/components/Navbar';
import { ScoreboardSkeleton } from '@/components/ScoreboardSkeleton';
import { Badge } from '@/components/ui/badge';
import { useBackendHealth } from '@/hooks/useBackendHealth';

export function MatchCentreShell() {
  const { status, errorMessage, lastCheckedAt, isRetrying, retry } =
    useBackendHealth();

  return (
    <div className="flex min-h-screen flex-col bg-[#f7f8fa] text-slate-900">
      <Navbar apiStatus={status} />

      <main
        id="main-content"
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10"
      >
        <section id="match-centre" aria-labelledby="match-centre-heading">
          {/* Heading & Honest Connectivity Distinction */}
          <div className="mb-6 flex flex-col gap-3 border-b border-slate-200/90 pb-6 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="default">Module 01 Foundation</Badge>
                <Badge variant="muted">Simulator Inactive</Badge>
              </div>
              <h1
                id="match-centre-heading"
                className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
              >
                Match Centre
              </h1>
              <p className="max-w-2xl text-sm leading-relaxed text-slate-600">
                Mobile-first real-time cricket match centre shell. API health is
                monitored live; match data and ball-by-ball streaming will attach
                in subsequent modules.
              </p>
            </div>
          </div>

          {/* Dynamic Backend Health States */}
          {status === 'checking' ? (
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Checking backend availability...
              </p>
              <ScoreboardSkeleton />
            </div>
          ) : null}

          {status === 'connected' ? (
            <MatchEmptyState
              lastCheckedAt={lastCheckedAt}
              onRefresh={retry}
              isRefreshing={isRetrying}
            />
          ) : null}

          {status === 'disconnected' ? (
            <ConnectionErrorState
              errorMessage={errorMessage}
              lastCheckedAt={lastCheckedAt}
              isRetrying={isRetrying}
              onRetry={retry}
            />
          ) : null}
        </section>
      </main>

      <footer className="border-t border-slate-200/90 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-2 px-4 py-5 text-xs text-slate-500 sm:flex-row sm:items-center sm:px-6">
          <p className="font-medium text-slate-600">
            Krikbuzz Live &mdash; Module 01 Project Foundation
          </p>
          <p>
            API Proxy:{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700">
              /api/health
            </code>{' '}
            &bull; WebSocket Stream: Pending Module 03
          </p>
        </div>
      </footer>
    </div>
  );
}
