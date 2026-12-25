'use client';

import type {
  AuthResponse,
  AuthUser,
  LoginRequest,
  SignupRequest,
} from '@krikbuzz/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { loginUser, signupUser } from '@/lib/api';
import {
  clearStoredSession,
  isJwtExpired,
  readStoredSession,
  saveStoredSession,
} from '@/lib/auth';

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  isReady: boolean;
  sessionNotice: string | null;
  login: (payload: LoginRequest) => Promise<AuthResponse>;
  signup: (payload: SignupRequest) => Promise<AuthResponse>;
  logout: () => void;
  handleUnauthorized: (message?: string) => void;
  clearSessionNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  useEffect(() => {
    const stored = readStoredSession();
    if (stored) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setToken(stored.token);
      setUser(stored.user);
    }
    setIsReady(true);
  }, []);

  useEffect(() => {
    if (!token) {
      return;
    }

    const timer = window.setInterval(() => {
      if (isJwtExpired(token)) {
        clearStoredSession();
        setToken(null);
        setUser(null);
        setSessionNotice('Your session expired. Please sign in again.');
      }
    }, 30_000);

    return () => {
      window.clearInterval(timer);
    };
  }, [token]);

  const login = useCallback(async (payload: LoginRequest) => {
    const res = await loginUser(payload);
    saveStoredSession(res);
    setToken(res.token);
    setUser(res.user);
    setSessionNotice(null);
    return res;
  }, []);

  const signup = useCallback(async (payload: SignupRequest) => {
    const res = await signupUser(payload);
    saveStoredSession(res);
    setToken(res.token);
    setUser(res.user);
    setSessionNotice(null);
    return res;
  }, []);

  const logout = useCallback(() => {
    clearStoredSession();
    setToken(null);
    setUser(null);
    setSessionNotice(null);
  }, []);

  const handleUnauthorized = useCallback((message?: string) => {
    clearStoredSession();
    setToken(null);
    setUser(null);
    setSessionNotice(
      message ?? 'Your session expired. Please sign in again.',
    );
  }, []);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      isReady,
      sessionNotice,
      login,
      signup,
      logout,
      handleUnauthorized,
      clearSessionNotice,
    }),
    [
      user,
      token,
      isReady,
      sessionNotice,
      login,
      signup,
      logout,
      handleUnauthorized,
      clearSessionNotice,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuthSession(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuthSession must be used inside AuthProvider');
  }
  return ctx;
}
