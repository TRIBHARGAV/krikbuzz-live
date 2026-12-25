'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  LayoutGrid,
  LogOut,
  Menu,
  MessageSquare,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import { useAuthSession } from '@/components/AuthProvider';
import { ConnectionStatusBadge } from '@/components/ConnectionStatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ApiConnectionStatus } from '@/types/health';

interface NavSectionItem {
  id: string;
  label: string;
  href: string;
  active: boolean;
  icon: typeof LayoutGrid;
}

const NAV_ITEMS: NavSectionItem[] = [
  {
    id: 'match-centre',
    label: 'Match Centre',
    href: '#match-centre',
    active: true,
    icon: LayoutGrid,
  },
  {
    id: 'predictions',
    label: 'Predictions',
    href: '#predictions',
    active: true,
    icon: Target,
  },
  {
    id: 'leaderboard',
    label: 'Leaderboard',
    href: '#leaderboard',
    active: true,
    icon: Trophy,
  },
  {
    id: 'fan-chat',
    label: 'Fan Chat',
    href: '#fan-chat',
    active: false,
    icon: MessageSquare,
  },
];

interface NavbarProps {
  apiStatus: ApiConnectionStatus;
}

export function Navbar({ apiStatus }: NavbarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { user, isReady, logout } = useAuthSession();

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/90 bg-white/95 backdrop-blur-xs">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        {/* Original Krikbuzz Live Wordmark */}
        <a
          href="#match-centre"
          className="flex shrink-0 items-center gap-2.5 rounded-lg py-1 pr-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
        >
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 shadow-2xs"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              className="h-5 w-5"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M7 20V5" />
              <path d="M12 20V4" />
              <path d="M17 20V5" />
              <path d="M6 6h12" />
              <circle cx="18.5" cy="16.5" r="2.5" fill="currentColor" />
            </svg>
          </span>
          <div className="flex flex-col">
            <span className="whitespace-nowrap text-sm font-bold tracking-tight text-slate-900 sm:text-lg">
              Krikbuzz <span className="text-emerald-700">Live</span>
            </span>
            <span className="hidden text-[11px] font-medium tracking-wide text-slate-500 sm:block">
              Real-Time Match Centre
            </span>
          </div>
        </a>

        {/* Desktop Navigation */}
        <nav aria-label="Primary sections" className="hidden items-center gap-1 md:flex">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            if (item.active) {
              return (
                <a
                  key={item.id}
                  href={item.href}
                  aria-current="page"
                  className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/90 px-3 py-1.5 text-sm font-semibold text-emerald-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
                >
                  <Icon className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span>{item.label}</span>
                </a>
              );
            }

            return (
              <span
                key={item.id}
                tabIndex={0}
                aria-disabled="true"
                title={`${item.label} arrives in a future module`}
                className="inline-flex cursor-not-allowed items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
              >
                <Icon className="h-4 w-4 text-slate-400" aria-hidden="true" />
                <span>{item.label}</span>
                <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
                  Soon
                </Badge>
              </span>
            );
          })}
        </nav>

        {/* Status Indicator + Auth Controls + Mobile Menu Toggle */}
        <div className="flex shrink-0 items-center gap-2">
          <ConnectionStatusBadge status={apiStatus} />
          {isReady ? (
            user ? (
              <div className="hidden items-center gap-2 sm:flex">
                <Badge variant={user.role === 'admin' ? 'emerald' : 'muted'}>
                  {user.name} ({user.role})
                </Badge>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={logout}
                  aria-label="Sign out"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign out</span>
                </Button>
              </div>
            ) : (
              <div className="hidden items-center gap-1.5 sm:flex">
                <Link
                  href="/login"
                  className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Sign in
                </Link>
                <Link
                  href="/signup"
                  className="inline-flex h-8 items-center rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  Sign up
                </Link>
              </div>
            )
          ) : null}
          <Button
            variant="outline"
            size="icon"
            className="md:hidden"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-primary-nav"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            {mobileMenuOpen ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      <nav
        id="mobile-primary-nav"
        aria-label="Mobile sections"
        className={cn(
          'border-t border-slate-200/80 bg-white px-4 py-3 md:hidden',
          mobileMenuOpen ? 'block' : 'hidden',
        )}
      >
        <ul className="space-y-1.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.id}>
                {item.active ? (
                  <a
                    href={item.href}
                    aria-current="page"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                      {item.label}
                    </span>
                    <Badge variant="emerald">Active</Badge>
                  </a>
                ) : (
                  <div
                    tabIndex={0}
                    aria-disabled="true"
                    className="flex cursor-not-allowed items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 text-slate-400" aria-hidden="true" />
                      {item.label}
                    </span>
                    <Badge variant="muted">Upcoming</Badge>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {isReady ? (
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
            {user ? (
              <>
                <Badge variant={user.role === 'admin' ? 'emerald' : 'muted'}>
                  {user.name} ({user.role})
                </Badge>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    logout();
                    setMobileMenuOpen(false);
                  }}
                >
                  Sign out
                </Button>
              </>
            ) : (
              <div className="flex w-full items-center gap-2">
                <Link
                  href="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex flex-1 items-center justify-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
                >
                  Sign in
                </Link>
                <Link
                  href="/signup"
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex flex-1 items-center justify-center rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white"
                >
                  Sign up
                </Link>
              </div>
            )}
          </div>
        ) : null}
      </nav>
    </header>
  );
}
