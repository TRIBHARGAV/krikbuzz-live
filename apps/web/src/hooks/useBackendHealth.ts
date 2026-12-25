'use client';

import { useCallback, useEffect, useState } from 'react';
import { fetchApiHealth } from '@/lib/api';
import type { BackendHealthState } from '@/types/health';

function formatCheckTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function useBackendHealth(): BackendHealthState & { retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<BackendHealthState>({
    status: 'checking',
    errorMessage: null,
    lastCheckedAt: null,
    isRetrying: false,
  });

  useEffect(() => {
    const controller = new AbortController();

    async function checkHealth(): Promise<void> {
      try {
        await fetchApiHealth(controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        setState({
          status: 'connected',
          errorMessage: null,
          lastCheckedAt: formatCheckTime(),
          isRetrying: false,
        });
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to connect to the backend health endpoint';

        setState({
          status: 'disconnected',
          errorMessage: message,
          lastCheckedAt: formatCheckTime(),
          isRetrying: false,
        });
      }
    }

    void checkHealth();

    return () => {
      controller.abort();
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setState((prev) => ({
      ...prev,
      status: 'checking',
      errorMessage: null,
      isRetrying: true,
    }));
    setAttempt((prev) => prev + 1);
  }, []);

  return {
    ...state,
    retry,
  };
}
