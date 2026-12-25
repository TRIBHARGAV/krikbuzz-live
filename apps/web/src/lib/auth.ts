import type { AuthResponse, AuthUser } from '@krikbuzz/shared';

export const AUTH_STORAGE_KEY = 'krikbuzz_auth_session';

export interface StoredAuthSession {
  token: string;
  user: AuthUser;
}

/**
 * Decodes the JWT `exp` claim on the client purely to detect expired sessions
 * proactively before sending authenticated requests. Signature verification
 * always happens on the backend.
 */
export function isJwtExpired(token: string, nowMs = Date.now()): boolean {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1]) {
      return true;
    }
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(
      base64.length + ((4 - (base64.length % 4)) % 4),
      '=',
    );
    const json =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const payload = JSON.parse(json) as { exp?: unknown };
    if (typeof payload.exp !== 'number') {
      return false;
    }
    return payload.exp * 1000 <= nowMs;
  } catch {
    return true;
  }
}

export function readStoredSession(): StoredAuthSession | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<StoredAuthSession>;
    if (
      typeof parsed.token !== 'string' ||
      !parsed.token ||
      !parsed.user ||
      typeof parsed.user.id !== 'string' ||
      typeof parsed.user.email !== 'string' ||
      typeof parsed.user.name !== 'string' ||
      (parsed.user.role !== 'fan' && parsed.user.role !== 'admin')
    ) {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
      return null;
    }

    if (isJwtExpired(parsed.token)) {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
      return null;
    }

    return {
      token: parsed.token,
      user: parsed.user,
    };
  } catch {
    return null;
  }
}

export function saveStoredSession(session: AuthResponse): void {
  if (typeof window === 'undefined') {
    return;
  }
  window.localStorage.setItem(
    AUTH_STORAGE_KEY,
    JSON.stringify({ token: session.token, user: session.user }),
  );
}

export function clearStoredSession(): void {
  if (typeof window === 'undefined') {
    return;
  }
  window.localStorage.removeItem(AUTH_STORAGE_KEY);
}
