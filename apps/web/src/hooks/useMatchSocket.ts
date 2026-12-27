'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  WsBallCommentaryMessage,
  WsBallDeliveryMessage,
  WsChatMessage,
  WsMatchStatusMessage,
  WsPredictionOverScoredMessage,
  WsServerMessage,
} from '@krikbuzz/shared';
import {
  calculateReconnectDelayMs,
  resolveWebSocketUrl,
} from '@/lib/matchState';

export type WsConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'replaying'
  | 'reconnecting'
  | 'offline'
  | 'error';

export interface UseMatchSocketOptions {
  matchId: string | null;
  initialSeq?: number;
  enabled?: boolean;
  onBallDelivery?: (message: WsBallDeliveryMessage) => void;
  onBallCommentary?: (message: WsBallCommentaryMessage) => void;
  onMatchStatus?: (message: WsMatchStatusMessage) => void;
  onPredictionOverScored?: (message: WsPredictionOverScoredMessage) => void;
  onChatMessage?: (message: WsChatMessage) => void;
  onReconcileNeeded?: (lastSeq: number) => void;
}

export interface UseMatchSocketResult {
  wsStatus: WsConnectionStatus;
  lastSeq: number;
  lastError: string | null;
  reconnectAttempt: number;
  syncSeq: (seq: number) => void;
}

export function useMatchSocket({
  matchId,
  initialSeq = 0,
  enabled = true,
  onBallDelivery,
  onBallCommentary,
  onMatchStatus,
  onPredictionOverScored,
  onChatMessage,
  onReconcileNeeded,
}: UseMatchSocketOptions): UseMatchSocketResult {
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('idle');
  const [lastSeq, setLastSeq] = useState<number>(initialSeq);
  const [lastError, setLastError] = useState<string | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState<number>(0);

  const initialSeqRef = useRef<number>(initialSeq);
  const lastSeqRef = useRef<number>(initialSeq);
  const seenSeqsRef = useRef<Set<number>>(new Set());
  const hasConnectedOnceRef = useRef<boolean>(false);
  const subscribedMatchRef = useRef<string | null>(null);

  const onBallDeliveryRef = useRef(onBallDelivery);
  const onBallCommentaryRef = useRef(onBallCommentary);
  const onMatchStatusRef = useRef(onMatchStatus);
  const onPredictionOverScoredRef = useRef(onPredictionOverScored);
  const onChatMessageRef = useRef(onChatMessage);
  const onReconcileNeededRef = useRef(onReconcileNeeded);

  useEffect(() => {
    initialSeqRef.current = initialSeq;
  }, [initialSeq]);

  useEffect(() => {
    onBallDeliveryRef.current = onBallDelivery;
    onBallCommentaryRef.current = onBallCommentary;
    onMatchStatusRef.current = onMatchStatus;
    onPredictionOverScoredRef.current = onPredictionOverScored;
    onChatMessageRef.current = onChatMessage;
    onReconcileNeededRef.current = onReconcileNeeded;
  }, [
    onBallDelivery,
    onBallCommentary,
    onMatchStatus,
    onPredictionOverScored,
    onChatMessage,
    onReconcileNeeded,
  ]);

  const syncSeq = useCallback((seq: number) => {
    if (seq > lastSeqRef.current) {
      lastSeqRef.current = seq;
      setLastSeq(seq);
    }
  }, []);

  useEffect(() => {
    seenSeqsRef.current.clear();
    hasConnectedOnceRef.current = false;
    subscribedMatchRef.current = null;
    lastSeqRef.current = initialSeqRef.current;
  }, [matchId]);

  useEffect(() => {
    if (!enabled || !matchId) {
      return;
    }

    let isDisposed = false;
    let activeSocket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attemptCount = 0;

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const closeSocketCleanly = () => {
      if (activeSocket) {
        const sock = activeSocket;
        activeSocket = null;
        sock.onopen = null;
        sock.onmessage = null;
        sock.onerror = null;
        sock.onclose = null;
        if (
          sock.readyState === WebSocket.OPEN ||
          sock.readyState === WebSocket.CONNECTING
        ) {
          sock.close();
        }
      }
    };

    const scheduleReconnect = () => {
      if (isDisposed) {
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setWsStatus('offline');
        return;
      }

      clearReconnectTimer();
      const delayMs = calculateReconnectDelayMs(attemptCount);
      attemptCount += 1;
      setReconnectAttempt(attemptCount);
      setWsStatus('reconnecting');

      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delayMs);
    };

    const connect = () => {
      if (isDisposed) {
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setWsStatus('offline');
        return;
      }

      closeSocketCleanly();
      setWsStatus(attemptCount > 0 ? 'reconnecting' : 'connecting');

      let ws: WebSocket;
      try {
        const wsUrl = resolveWebSocketUrl({
          matchId,
          since: lastSeqRef.current > 0 ? lastSeqRef.current : 0,
        });
        ws = new WebSocket(wsUrl);
      } catch (err) {
        setLastError(
          err instanceof Error ? err.message : 'Failed to create WebSocket',
        );
        scheduleReconnect();
        return;
      }

      activeSocket = ws;

      ws.onopen = () => {
        if (isDisposed || activeSocket !== ws) {
          ws.close();
          return;
        }

        const isReconnect = hasConnectedOnceRef.current;
        hasConnectedOnceRef.current = true;
        attemptCount = 0;
        setReconnectAttempt(0);
        setLastError(null);
        subscribedMatchRef.current = matchId;

        if (isReconnect) {
          onReconcileNeededRef.current?.(lastSeqRef.current);
        }
      };

      ws.onmessage = (event) => {
        if (isDisposed || activeSocket !== ws) {
          return;
        }

        let msg: WsServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as WsServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'connected':
            break;

          case 'subscribed':
            if (msg.matchId === matchId) {
              setWsStatus(msg.lastSeq !== undefined ? 'replaying' : 'connected');
            }
            break;

          case 'ball':
          case 'ball_delivery':
            if (msg.matchId !== matchId) {
              break;
            }
            if (
              msg.seq <= lastSeqRef.current ||
              seenSeqsRef.current.has(msg.seq)
            ) {
              break;
            }
            seenSeqsRef.current.add(msg.seq);
            lastSeqRef.current = msg.seq;
            setLastSeq(msg.seq);
            onBallDeliveryRef.current?.(
              msg.type === 'ball'
                ? ({
                    ...msg,
                    type: 'ball_delivery',
                  } as WsBallDeliveryMessage)
                : msg,
            );
            break;

          case 'replay_complete':
            if (msg.matchId === matchId) {
              if (msg.toSeq > lastSeqRef.current) {
                lastSeqRef.current = msg.toSeq;
                setLastSeq(msg.toSeq);
              }
              setWsStatus('connected');
            }
            break;

          case 'match_status':
            if (msg.matchId === matchId) {
              onMatchStatusRef.current?.(msg);
            }
            break;

          case 'prediction_over_scored':
            if (msg.matchId === matchId) {
              onPredictionOverScoredRef.current?.(msg);
            }
            break;

          case 'chat_message':
            if (msg.matchId === matchId) {
              onChatMessageRef.current?.(msg);
            }
            break;

          case 'ball_commentary':
            if (msg.matchId === matchId) {
              onBallCommentaryRef.current?.(msg);
            }
            break;

          case 'pong':
            break;

          case 'error':
            setLastError(msg.message);
            setWsStatus('error');
            break;
        }
      };

      ws.onerror = () => {
        if (isDisposed || activeSocket !== ws) {
          return;
        }
        setLastError('WebSocket connection error');
      };

      ws.onclose = () => {
        if (isDisposed || activeSocket !== ws) {
          return;
        }
        subscribedMatchRef.current = null;
        scheduleReconnect();
      };
    };

    const handleOffline = () => {
      if (isDisposed) {
        return;
      }
      clearReconnectTimer();
      subscribedMatchRef.current = null;
      closeSocketCleanly();
      setWsStatus('offline');
    };

    const handleOnline = () => {
      if (isDisposed) {
        return;
      }
      attemptCount = 0;
      setReconnectAttempt(0);
      connect();
      onReconcileNeededRef.current?.(lastSeqRef.current);
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    connect();

    return () => {
      isDisposed = true;
      subscribedMatchRef.current = null;
      clearReconnectTimer();
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      closeSocketCleanly();
    };
  }, [matchId, enabled]);

  return {
    wsStatus: !enabled || !matchId ? 'idle' : wsStatus,
    lastSeq,
    lastError,
    reconnectAttempt,
    syncSeq,
  };
}
