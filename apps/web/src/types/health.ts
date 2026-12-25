import type { ApiConnectionStatus, HealthResponse } from '@krikbuzz/shared';

export type { ApiConnectionStatus, HealthResponse };

export interface BackendHealthState {
  status: ApiConnectionStatus;
  errorMessage: string | null;
  lastCheckedAt: string | null;
  isRetrying: boolean;
}
