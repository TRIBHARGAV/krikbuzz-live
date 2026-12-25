'use client';

import { Activity, AlertCircle, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { ApiConnectionStatus } from '@/types/health';

interface ConnectionStatusBadgeProps {
  status: ApiConnectionStatus;
}

export function ConnectionStatusBadge({ status }: ConnectionStatusBadgeProps) {
  if (status === 'checking') {
    return (
      <Badge variant="amber" aria-live="polite" data-testid="api-status-badge">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <span>Checking API</span>
      </Badge>
    );
  }

  if (status === 'connected') {
    return (
      <Badge variant="emerald" aria-live="polite" data-testid="api-status-badge">
        <span
          className="h-2 w-2 rounded-full bg-emerald-600"
          aria-hidden="true"
        />
        <Activity className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
        <span>API Connected</span>
      </Badge>
    );
  }

  return (
    <Badge variant="danger" aria-live="polite" data-testid="api-status-badge">
      <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
      <span>API Unreachable</span>
    </Badge>
  );
}
