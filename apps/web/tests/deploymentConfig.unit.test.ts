import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchApiHealth,
  normalizeApiBaseUrl,
  resolveApiUrl,
} from '../src/lib/api';
import {
  normalizeAndValidateWebSocketUrl,
  resolveWebSocketUrl,
} from '../src/lib/matchState';

describe('Module 10 & Production WS Fix - Frontend URL Resolution', () => {
  const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
  const originalWsUrl = process.env.NEXT_PUBLIC_WS_URL;

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalApiUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_URL;
    } else {
      process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
    }

    if (originalWsUrl === undefined) {
      delete process.env.NEXT_PUBLIC_WS_URL;
    } else {
      process.env.NEXT_PUBLIC_WS_URL = originalWsUrl;
    }
  });

  it('uses relative /api paths when NEXT_PUBLIC_API_URL is unset', () => {
    delete process.env.NEXT_PUBLIC_API_URL;
    expect(resolveApiUrl('/api/health')).toBe('/api/health');
  });

  it('prefixes NEXT_PUBLIC_API_URL cleanly without duplicate slashes', () => {
    process.env.NEXT_PUBLIC_API_URL = 'https://api.krikbuzz.example.com/';
    expect(resolveApiUrl('/api/matches')).toBe(
      'https://api.krikbuzz.example.com/api/matches',
    );
  });

  it('resolves production WSS URL and avoids duplicate /ws', () => {
    process.env.NEXT_PUBLIC_WS_URL = 'wss://krikbuzz-live-55d1.onrender.com/ws';
    expect(resolveWebSocketUrl()).toBe(
      'wss://krikbuzz-live-55d1.onrender.com/ws',
    );

    process.env.NEXT_PUBLIC_WS_URL = 'wss://krikbuzz-live-55d1.onrender.com';
    expect(resolveWebSocketUrl()).toBe(
      'wss://krikbuzz-live-55d1.onrender.com/ws',
    );
  });

  it('repairs accidental ss:// scheme typo and derives WSS from NEXT_PUBLIC_API_URL', () => {
    process.env.NEXT_PUBLIC_WS_URL = 'ss://krikbuzz-live-55d1.onrender.com/ws';
    expect(resolveWebSocketUrl()).toBe(
      'wss://krikbuzz-live-55d1.onrender.com/ws',
    );

    delete process.env.NEXT_PUBLIC_WS_URL;
    process.env.NEXT_PUBLIC_API_URL = 'https://krikbuzz-live-55d1.onrender.com';
    expect(resolveWebSocketUrl()).toBe(
      'wss://krikbuzz-live-55d1.onrender.com/ws',
    );
  });

  it('resolves local development WS URL and builds matchId + since query params', () => {
    delete process.env.NEXT_PUBLIC_WS_URL;
    delete process.env.NEXT_PUBLIC_API_URL;
    expect(resolveWebSocketUrl({ matchId: 'demo', since: 42 })).toBe(
      'ws://localhost:4000/ws?matchId=demo&since=42',
    );
  });

  it('rejects invalid WebSocket protocols and refuses silent Vercel domain fallback', () => {
    expect(() =>
      normalizeAndValidateWebSocketUrl('ftp://example.com/ws'),
    ).toThrow(/Invalid WebSocket protocol/);
    expect(() => normalizeAndValidateWebSocketUrl('   ')).toThrow(
      /must not be empty/,
    );

    delete process.env.NEXT_PUBLIC_WS_URL;
    delete process.env.NEXT_PUBLIC_API_URL;
    vi.stubGlobal('window', {
      location: {
        protocol: 'https:',
        hostname: 'web-iota-pied-56.vercel.app',
        port: '',
        host: 'web-iota-pied-56.vercel.app',
      },
    });
    expect(() => resolveWebSocketUrl()).toThrow(
      /WebSocket URL is not configured/,
    );
  });

  it('normalizes NEXT_PUBLIC_API_URL with missing scheme or surrounding quotes', () => {
    expect(normalizeApiBaseUrl('"https://krikbuzz-live-55d1.onrender.com/"')).toBe(
      'https://krikbuzz-live-55d1.onrender.com',
    );
    expect(normalizeApiBaseUrl('krikbuzz-live-55d1.onrender.com')).toBe(
      'https://krikbuzz-live-55d1.onrender.com',
    );
    expect(normalizeApiBaseUrl('localhost:4000/')).toBe('http://localhost:4000');

    process.env.NEXT_PUBLIC_API_URL = 'krikbuzz-live-55d1.onrender.com/';
    expect(resolveApiUrl('/api/health')).toBe(
      'https://krikbuzz-live-55d1.onrender.com/api/health',
    );
  });

  it('aborts /api/health with REQUEST_TIMEOUT when the server does not respond', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          (_url: string, init?: RequestInit) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                reject(new DOMException('Aborted', 'AbortError'));
              });
            }),
        ),
      );

      const healthPromise = fetchApiHealth();
      const assertion = expect(healthPromise).rejects.toMatchObject({
        status: 408,
        code: 'REQUEST_TIMEOUT',
      });
      await vi.advanceTimersByTimeAsync(10_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
