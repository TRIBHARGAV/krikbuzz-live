'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import type { AuthUser } from '@krikbuzz/shared';
import { HelpCircle, Loader2, Send, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { ApiError } from '@/lib/api';

export const SUGGESTED_MATCH_QUESTIONS = [
  'Who is the top scorer?',
  'What is the total score and wickets?',
  'What is the current run rate?',
  'What happened in recent deliveries?',
] as const;

export function formatAskMatchError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 503) {
      return 'Ask the Match AI service is temporarily unavailable. Please try again later.';
    }
    if (err.status === 429) {
      return 'You are asking questions too quickly. Please wait a moment and try again.';
    }
    if (err.status === 400) {
      return err.message;
    }
  }
  return 'Unable to answer your question right now. Please try again.';
}

interface AskMatchCardProps {
  currentUser: AuthUser | null;
  onAskQuestion: (question: string) => Promise<string | null>;
  isAsking: boolean;
  answer: string | null;
  lastQuestion: string | null;
  error: string | null;
}

export function AskMatchCard({
  currentUser,
  onAskQuestion,
  isAsking,
  answer,
  lastQuestion,
  error,
}: AskMatchCardProps) {
  const [question, setQuestion] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const submitQuestion = async (text: string) => {
    const trimmed = text.trim();
    if (trimmed.length < 3) {
      setLocalError('Please enter a question of at least 3 characters.');
      return;
    }
    if (trimmed.length > 300) {
      setLocalError('Question cannot exceed 300 characters.');
      return;
    }
    setLocalError(null);
    await onAskQuestion(trimmed);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitQuestion(question);
  };

  const activeError = localError ?? error;

  return (
    <section id="ask-match" aria-labelledby="ask-match-heading">
      <Card className="border-slate-200/90 bg-white">
        <CardHeader className="border-b border-slate-100 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle
                id="ask-match-heading"
                className="flex items-center gap-2 text-lg"
              >
                <Sparkles
                  className="h-5 w-5 text-emerald-700"
                  aria-hidden="true"
                />
                Ask the Match
              </CardTitle>
              <CardDescription className="mt-1">
                Ask grounded questions answered strictly from persisted match
                statistics.
              </CardDescription>
            </div>
            <Badge variant="muted">Grounded AI</Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pt-4">
          {/* Suggested Questions */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Suggested Questions
            </p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTED_MATCH_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={!currentUser || isAsking}
                  onClick={() => {
                    setQuestion(q);
                    void submitQuestion(q);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <HelpCircle
                    className="h-3.5 w-3.5 text-emerald-700"
                    aria-hidden="true"
                  />
                  <span>{q}</span>
                </button>
              ))}
            </div>
          </div>

          {!currentUser ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
              <span>Sign in to ask grounded questions about this match.</span>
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
            <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
              <label htmlFor="ask-match-input" className="sr-only">
                Ask a question about the match
              </label>
              <input
                id="ask-match-input"
                type="text"
                maxLength={300}
                value={question}
                disabled={isAsking}
                onChange={(e) => {
                  setQuestion(e.target.value);
                  if (localError) {
                    setLocalError(null);
                  }
                }}
                placeholder="Ask about top scorer, run rate, wickets, or recent balls..."
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 disabled:bg-slate-50"
              />
              <Button
                type="submit"
                disabled={isAsking || question.trim().length < 3}
                className="shrink-0"
              >
                {isAsking ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Asking...</span>
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" aria-hidden="true" />
                    <span>Ask</span>
                  </>
                )}
              </Button>
            </form>
          )}

          {activeError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
            >
              {activeError}
            </div>
          ) : null}

          {answer ? (
            <div
              data-testid="ask-match-answer"
              className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-slate-800"
            >
              {lastQuestion ? (
                <p className="mb-1 text-xs font-semibold text-emerald-900">
                  Q: {lastQuestion}
                </p>
              ) : null}
              <p className="leading-relaxed">{answer}</p>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </section>
  );
}
