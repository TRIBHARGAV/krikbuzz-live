'use client';

import { Radio, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { WsConnectionStatus } from '@/hooks/useMatchSocket';

interface WsStatusBadgeProps {
  status: WsConnectionStatus;
  reconnectAttempt?: number;
}

export function WsStatusBadge({
  status,
  reconnectAttempt = 0,
}: WsStatusBadgeProps) {
  switch (status) {
    case 'connected':
      return (
        <Badge variant="emerald" data-testid="ws-status-badge">
          <span
            className="h-2 w-2 rounded-full bg-emerald-600"
            aria-hidden="true"
          />
          <Radio className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
          <span>Live Stream</span>
        </Badge>
      );

    case 'replaying':
      return (
        <Badge variant="amber" data-testid="ws-status-badge">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>Syncing Replay</span>
        </Badge>
      );

    case 'reconnecting':
      return (
        <Badge variant="amber" data-testid="ws-status-badge">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>
            Reconnecting{reconnectAttempt > 1 ? ` (${reconnectAttempt})` : '...'}
          </span>
        </Badge>
      );

    case 'connecting':
      return (
        <Badge variant="default" data-testid="ws-status-badge">
          <Wifi className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          <span>Connecting Stream</span>
        </Badge>
      );

    case 'offline':
      return (
        <Badge variant="danger" data-testid="ws-status-badge">
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Offline</span>
        </Badge>
      );

    case 'error':
      return (
        <Badge variant="danger" data-testid="ws-status-badge">
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Stream Error</span>
        </Badge>
      );

    default:
      return (
        <Badge variant="muted" data-testid="ws-status-badge">
          <Wifi className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          <span>Stream Idle</span>
        </Badge>
      );
  }
}
