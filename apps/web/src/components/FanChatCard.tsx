'use client';

import Link from 'next/link';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import type { AuthUser, ChatMessageRecord } from '@krikbuzz/shared';
import { MessageSquare, RefreshCw, Send, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { WsStatusBadge } from '@/components/WsStatusBadge';
import type { WsConnectionStatus } from '@/hooks/useMatchSocket';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

export const MAX_CHAT_MESSAGE_LENGTH = 500;

/**
 * Maps backend HTTP status codes and network failures to safe, user-friendly
 * chat feedback without exposing internal prompts or moderation details.
 */
export function formatChatSubmissionError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 422) {
      return 'Your message was not posted because it does not meet community guidelines.';
    }
    if (err.status === 429) {
      return 'You are sending messages too fast. Please wait a moment and try again.';
    }
    if (err.status === 503) {
      return 'AI moderation is temporarily unavailable. Please try again later.';
    }
    if (err.status === 400) {
      return err.message;
    }
  }
  return 'Unable to send your message right now. Please check your connection and try again.';
}

function formatMessageTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

interface FanChatCardProps {
  messages: ChatMessageRecord[];
  currentUser: AuthUser | null;
  wsStatus: WsConnectionStatus;
  reconnectAttempt: number;
  loading: boolean;
  loadingOlder: boolean;
  error: string | null;
  hasMore: boolean;
  isSubmitting: boolean;
  submitError: string | null;
  onLoadOlder: () => Promise<void>;
  onRefresh: () => void;
  onSendMessage: (text: string) => Promise<boolean>;
  onClearSubmitError?: () => void;
}

export function FanChatCard({
  messages,
  currentUser,
  wsStatus,
  reconnectAttempt,
  loading,
  loadingOlder,
  error,
  hasMore,
  isSubmitting,
  submitError,
  onLoadOlder,
  onRefresh,
  onSendMessage,
  onClearSubmitError,
}: FanChatCardProps) {
  const [draft, setDraft] = useState('');
  const [localValidationError, setLocalValidationError] = useState<
    string | null
  >(null);
  const [hasUnreadBelow, setHasUnreadBelow] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const prevScrollHeightRef = useRef<number | null>(null);
  const prevFirstMessageIdRef = useRef<string | null>(null);
  const prevLastMessageIdRef = useRef<string | null>(null);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) {
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= 48;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) {
      setHasUnreadBelow(false);
    }
  };

  // Preserve scroll position when prepending older messages via cursor pagination
  useLayoutEffect(() => {
    const el = listRef.current;
    const firstId = messages[0]?.id ?? null;
    const lastId = messages[messages.length - 1]?.id ?? null;

    if (
      el &&
      prevScrollHeightRef.current !== null &&
      firstId !== null &&
      firstId !== prevFirstMessageIdRef.current
    ) {
      const heightDiff = el.scrollHeight - prevScrollHeightRef.current;
      if (heightDiff > 0) {
        el.scrollTop += heightDiff;
      }
      prevScrollHeightRef.current = null;
    } else if (
      el &&
      lastId !== null &&
      lastId !== prevLastMessageIdRef.current
    ) {
      if (isNearBottomRef.current || prevLastMessageIdRef.current === null) {
        el.scrollTop = el.scrollHeight;
      }
    }

    prevFirstMessageIdRef.current = firstId;
    prevLastMessageIdRef.current = lastId;
  }, [messages]);

  useEffect(() => {
    const lastId = messages[messages.length - 1]?.id ?? null;
    if (lastId && !isNearBottomRef.current) {
      setHasUnreadBelow(true);
    }
  }, [messages]);

  const trimmedLength = draft.trim().length;
  const rawLength = draft.length;
  const isOverLimit = rawLength > MAX_CHAT_MESSAGE_LENGTH;
  const canSend =
    Boolean(currentUser) &&
    trimmedLength > 0 &&
    !isOverLimit &&
    !isSubmitting;

  const handleLoadOlderClick = async () => {
    if (listRef.current) {
      prevScrollHeightRef.current = listRef.current.scrollHeight;
    }
    await onLoadOlder();
  };

  const handleAttemptSend = async () => {
    if (!currentUser || isSubmitting) {
      return;
    }
    const trimmed = draft.trim();
    if (trimmed.length === 0) {
      setLocalValidationError('Please enter a message before sending.');
      return;
    }
    if (draft.length > MAX_CHAT_MESSAGE_LENGTH) {
      setLocalValidationError(
        `Messages cannot exceed ${MAX_CHAT_MESSAGE_LENGTH} characters.`,
      );
      return;
    }

    setLocalValidationError(null);
    const sent = await onSendMessage(trimmed);
    if (sent) {
      setDraft('');
      isNearBottomRef.current = true;
      setHasUnreadBelow(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void handleAttemptSend();
    }
  };

  const activeError = localValidationError ?? submitError;

  return (
    <section id="fan-chat" aria-labelledby="fan-chat-heading">
      <Card className="border-slate-200/90 bg-white">
        <CardHeader className="border-b border-slate-100 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle
                id="fan-chat-heading"
                className="flex items-center gap-2 text-lg"
              >
                <MessageSquare
                  className="h-5 w-5 text-emerald-700"
                  aria-hidden="true"
                />
                Fan Chat
              </CardTitle>
              <CardDescription className="mt-1">
                Live match discussion moderated automatically by Gemini AI.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <WsStatusBadge
                status={wsStatus}
                reconnectAttempt={reconnectAttempt}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRefresh}
                disabled={loading}
              >
                <RefreshCw
                  className={cn('h-3.5 w-3.5', loading && 'animate-spin')}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pt-4">
          {/* Message History Box */}
          <div className="relative">
            <div
              ref={listRef}
              onScroll={handleScroll}
              data-testid="fan-chat-list"
              className="max-h-96 min-h-56 space-y-2.5 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4"
            >
              {hasMore ? (
                <div className="flex justify-center pb-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loadingOlder}
                    onClick={() => void handleLoadOlderClick()}
                  >
                    {loadingOlder ? 'Loading older...' : 'Load Older Messages'}
                  </Button>
                </div>
              ) : null}

              {loading && messages.length === 0 ? (
                <div className="space-y-2" data-testid="fan-chat-loading">
                  <div className="h-12 animate-pulse rounded-xl bg-slate-200/70" />
                  <div className="h-12 animate-pulse rounded-xl bg-slate-200/70" />
                  <div className="h-12 animate-pulse rounded-xl bg-slate-200/70" />
                </div>
              ) : error && messages.length === 0 ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800"
                >
                  <span>{error}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onRefresh}
                  >
                    Retry
                  </Button>
                </div>
              ) : messages.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500">
                  No fan messages yet. Start the match conversation!
                </p>
              ) : (
                messages.map((msg) => {
                  const isOwn =
                    currentUser !== null && msg.userId === currentUser.id;
                  const isAdmin = msg.userRole === 'admin';
                  return (
                    <article
                      key={msg.id}
                      data-testid={
                        isOwn ? 'chat-message-own' : 'chat-message-other'
                      }
                      className={cn(
                        'rounded-xl border px-3.5 py-2.5 text-sm shadow-2xs',
                        isOwn
                          ? 'border-emerald-200 bg-emerald-50/90'
                          : isAdmin
                            ? 'border-amber-200 bg-amber-50/70'
                            : 'border-slate-200 bg-white',
                      )}
                    >
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">
                            {msg.userName ?? 'Fan'}
                          </span>
                          {isAdmin ? (
                            <Badge
                              variant="amber"
                              className="px-1.5 py-0 text-[10px]"
                            >
                              Admin
                            </Badge>
                          ) : null}
                          {isOwn ? (
                            <Badge
                              variant="emerald"
                              className="px-1.5 py-0 text-[10px]"
                            >
                              You
                            </Badge>
                          ) : null}
                        </div>
                        <time
                          dateTime={msg.createdAt}
                          className="text-[11px] text-slate-500"
                        >
                          {formatMessageTime(msg.createdAt)}
                        </time>
                      </div>
                      <p className="whitespace-pre-wrap break-words text-slate-800">
                        {msg.text}
                      </p>
                    </article>
                  );
                })
              )}
            </div>

            {hasUnreadBelow ? (
              <div className="mt-2 flex justify-center">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (listRef.current) {
                      listRef.current.scrollTop = listRef.current.scrollHeight;
                    }
                    isNearBottomRef.current = true;
                    setHasUnreadBelow(false);
                  }}
                >
                  Jump to latest messages
                </Button>
              </div>
            ) : null}
          </div>

          {/* Feedback / Moderation Alert */}
          {activeError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
            >
              <ShieldAlert
                className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                aria-hidden="true"
              />
              <span>{activeError}</span>
            </div>
          ) : null}

          {/* Composer / Guest Read-Only Notice */}
          {!currentUser ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
              <span>
                You are viewing Fan Chat as a guest. Sign in to join the
                conversation.
              </span>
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
            <div className="space-y-2">
              <label htmlFor="fan-chat-input" className="sr-only">
                Send a fan chat message
              </label>
              <textarea
                id="fan-chat-input"
                rows={2}
                maxLength={MAX_CHAT_MESSAGE_LENGTH}
                value={draft}
                disabled={isSubmitting}
                onKeyDown={handleKeyDown}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (localValidationError) {
                    setLocalValidationError(null);
                  }
                  if (submitError) {
                    onClearSubmitError?.();
                  }
                }}
                placeholder="Share your match reaction... (Enter to send, Shift+Enter for new line)"
                className="w-full resize-none rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 disabled:bg-slate-50"
              />
              <div className="flex items-center justify-between gap-2">
                <span
                  className={cn(
                    'text-xs',
                    isOverLimit ? 'font-semibold text-rose-600' : 'text-slate-500',
                  )}
                >
                  {rawLength}/{MAX_CHAT_MESSAGE_LENGTH}
                </span>
                <Button
                  type="button"
                  size="sm"
                  disabled={!canSend}
                  onClick={() => void handleAttemptSend()}
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isSubmitting ? 'Sending...' : 'Send'}</span>
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
