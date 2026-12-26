import { afterEach, describe, expect, it } from 'vitest';
import { resolveApiUrl } from '../src/lib/api';
import { resolveWebSocketUrl } from '../src/lib/matchState';

describe('Module 10 - Frontend Deployment URL Resolution', () => {
  const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
  const originalWsUrl = process.env.NEXT_PUBLIC_WS_URL;

  afterEach(() => {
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

  it('uses NEXT_PUBLIC_WS_URL when configured for Vercel -> persistent backend WSS', () => {
    process.env.NEXT_PUBLIC_WS_URL = 'wss://api.krikbuzz.example.com/ws';
    expect(resolveWebSocketUrl()).toBe('wss://api.krikbuzz.example.com/ws');
  });
});
