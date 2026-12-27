import { AlertTriangle, RefreshCw, ServerOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface ConnectionErrorStateProps {
  errorMessage: string | null;
  lastCheckedAt: string | null;
  isRetrying: boolean;
  onRetry: () => void;
}

export function ConnectionErrorState({
  errorMessage,
  lastCheckedAt,
  isRetrying,
  onRetry,
}: ConnectionErrorStateProps) {
  return (
    <Card
      role="alert"
      data-testid="connection-error-state"
      className="overflow-hidden border-rose-200 bg-white"
    >
      <div className="h-1 w-full bg-rose-600/85" aria-hidden="true" />
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="danger">
            <ServerOff className="h-3.5 w-3.5" aria-hidden="true" />
            API Connection Failed
          </Badge>
          {lastCheckedAt ? (
            <span className="text-xs tabular-nums text-slate-500">
              Checked at {lastCheckedAt}
            </span>
          ) : null}
        </div>
        <CardTitle className="mt-2 flex items-center gap-2 text-xl text-slate-900">
          <AlertTriangle
            className="h-5 w-5 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>Unable to reach Krikbuzz Live API</span>
        </CardTitle>
        <CardDescription className="text-slate-600">
          The frontend could not verify backend health at{' '}
          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800">
            /api/health
          </code>
          .{' '}
          {process.env.NEXT_PUBLIC_API_URL
            ? 'Verify the backend service is online and permits this origin, then retry.'
            : 'Ensure the Express API server is running on port 4000 (or configure NEXT_PUBLIC_API_URL) and retry.'}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {errorMessage ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 py-2.5 font-mono text-xs text-rose-800">
            {errorMessage}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={onRetry}
            disabled={isRetrying}
            data-testid="retry-connection-button"
          >
            <RefreshCw
              className={isRetrying ? 'h-4 w-4 animate-spin' : 'h-4 w-4'}
              aria-hidden="true"
            />
            <span>{isRetrying ? 'Retrying...' : 'Retry connection'}</span>
          </Button>
          <span className="text-xs text-slate-500">
            Match connectivity remains offline until API health is restored.
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
