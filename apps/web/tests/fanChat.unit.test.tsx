import type { AuthUser, ChatMessageRecord } from '@krikbuzz/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FanChatCard,
  formatChatSubmissionError,
  MAX_CHAT_MESSAGE_LENGTH,
} from '@/components/FanChatCard';
import { ApiError, fetchMatchChatMessages, postMatchChatMessageApi } from '@/lib/api';
import { mergeChatMessages } from '@/lib/matchState';

function makeMsg(
  id: string,
  text: string,
  createdAt: string,
  overrides: Partial<ChatMessageRecord> = {},
): ChatMessageRecord {
  return {
    id,
    matchId: 'demo',
    userId: 'u1',
    userName: 'Alpha Fan',
    userRole: 'fan',
    text,
    moderationStatus: 'approved',
    createdAt,
    ...overrides,
  };
}

describe('Module 07 Stage 7.4 - Frontend Fan Chat Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders FanChatCard loading, empty, error, guest read-only, and authenticated states', () => {
    const loadingHtml = renderToStaticMarkup(
      <FanChatCard
        messages={[]}
        currentUser={null}
        wsStatus="connected"
        reconnectAttempt={0}
        loading={true}
        loadingOlder={false}
        error={null}
        hasMore={false}
        isSubmitting={false}
        submitError={null}
        onLoadOlder={async () => undefined}
        onRefresh={() => undefined}
        onSendMessage={async () => true}
      />,
    );
    expect(loadingHtml).toContain('data-testid="fan-chat-loading"');

    const emptyGuestHtml = renderToStaticMarkup(
      <FanChatCard
        messages={[]}
        currentUser={null}
        wsStatus="connected"
        reconnectAttempt={0}
        loading={false}
        loadingOlder={false}
        error={null}
        hasMore={false}
        isSubmitting={false}
        submitError={null}
        onLoadOlder={async () => undefined}
        onRefresh={() => undefined}
        onSendMessage={async () => true}
      />,
    );
    expect(emptyGuestHtml).toContain('No fan messages yet');
    expect(emptyGuestHtml).toContain('viewing Fan Chat as a guest');
    expect(emptyGuestHtml).not.toContain('id="fan-chat-input"');

    const errorHtml = renderToStaticMarkup(
      <FanChatCard
        messages={[]}
        currentUser={null}
        wsStatus="reconnecting"
        reconnectAttempt={1}
        loading={false}
        loadingOlder={false}
        error="Unable to load fan chat"
        hasMore={false}
        isSubmitting={false}
        submitError={null}
        onLoadOlder={async () => undefined}
        onRefresh={() => undefined}
        onSendMessage={async () => true}
      />,
    );
    expect(errorHtml).toContain('Unable to load fan chat');
    expect(errorHtml).toContain('Reconnecting...');

    const fanUser: AuthUser = {
      id: 'u1',
      email: 'fan@example.com',
      name: 'Alpha Fan',
      role: 'fan',
    };
    const activeHtml = renderToStaticMarkup(
      <FanChatCard
        messages={[
          makeMsg('m1', 'Welcome to match centre!', '2026-12-26T02:00:00.000Z', {
            userId: 'admin-1',
            userName: 'Match Admin',
            userRole: 'admin',
          }),
          makeMsg('m2', 'Go Strikers!', '2026-12-26T02:01:00.000Z'),
        ]}
        currentUser={fanUser}
        wsStatus="connected"
        reconnectAttempt={0}
        loading={false}
        loadingOlder={false}
        error={null}
        hasMore={true}
        isSubmitting={false}
        submitError={null}
        onLoadOlder={async () => undefined}
        onRefresh={() => undefined}
        onSendMessage={async () => true}
      />,
    );

    expect(activeHtml).toContain('Admin');
    expect(activeHtml).toContain('You');
    expect(activeHtml).toContain('Load Older Messages');
    expect(activeHtml).toContain(`0/${MAX_CHAT_MESSAGE_LENGTH}`);
    expect(activeHtml).toContain('id="fan-chat-input"');
  });

  it('maps HTTP 422 moderation, 429 rate limit, 503 outage, and network errors safely', () => {
    expect(
      formatChatSubmissionError(
        new ApiError(422, 'CHAT_MESSAGE_REJECTED', 'internal'),
      ),
    ).toContain('community guidelines');

    expect(
      formatChatSubmissionError(
        new ApiError(429, 'RATE_LIMIT_EXCEEDED', 'rate limit'),
      ),
    ).toContain('too fast');

    expect(
      formatChatSubmissionError(
        new ApiError(503, 'MODERATION_UNAVAILABLE', 'outage'),
      ),
    ).toContain('temporarily unavailable');

    expect(formatChatSubmissionError(new Error('Network down'))).toContain(
      'check your connection',
    );
  });

  it('posts chat messages with Bearer JWT and fetches cursor-paginated history', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        message: makeMsg('m3', 'Sixer!', '2026-12-26T02:02:00.000Z'),
      }),
    });

    const postRes = await postMatchChatMessageApi(
      'demo',
      { text: 'Sixer!' },
      'jwt-token',
    );
    expect(postRes.message.id).toBe('m3');
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/chat/demo/messages');

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 422,
      json: async () => ({
        error: {
          code: 'CHAT_MESSAGE_REJECTED',
          message: 'Rejected',
        },
      }),
    });
    await expect(
      postMatchChatMessageApi('demo', { text: 'bad' }, 'jwt-token'),
    ).rejects.toThrow(ApiError);

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        matchId: 'demo',
        messages: [makeMsg('m1', 'Earlier', '2026-12-26T01:59:00.000Z')],
        pagination: { limit: 30, nextCursor: null, hasMore: false },
      }),
    });
    const olderRes = await fetchMatchChatMessages('demo', {
      limit: 30,
      before: '2026-12-26T02:00:00.000Z|11111111-1111-4111-8111-111111111111',
    });
    expect(olderRes.messages).toHaveLength(1);
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain('before=');
  });

  it('deduplicates and orders older cursor messages, WS events, and reconnect REST history chronologically', () => {
    const older = makeMsg('m1', 'Older', '2026-12-26T02:00:00.000Z');
    const live = makeMsg('m2', 'Live WS', '2026-12-26T02:01:00.000Z');
    const newer = makeMsg('m3', 'Newest', '2026-12-26T02:02:00.000Z');

    const step1 = mergeChatMessages([live], [older]);
    const step2 = mergeChatMessages(step1, [live, newer]);

    expect(step2.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
  });
});
