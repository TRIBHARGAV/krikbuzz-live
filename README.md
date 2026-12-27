# KrikBuzz Live

**KrikBuzz Live** is a mobile-first, real-time cricket match centre built with Next.js, Express, PostgreSQL (Supabase), WebSockets, and Google Gemini AI. It delivers low-latency ball-by-ball score updates, sequence-based reconnect replay, over predictions with a live leaderboard, AI-moderated fan chat, asynchronous AI ball commentary, interactive historical match replay, and grounded match Q&A.

- **Live Frontend:** https://web-iota-pied-56.vercel.app
- **Live Backend API:** https://krikbuzz-live-55d1.onrender.com
- **Repository:** https://github.com/TRIBHARGAV/krikbuzz-live
- **Detailed Technical Design:** [ARCHITECTURE.md](./ARCHITECTURE.md)

---

## Table of Contents

- [Features Implemented](#features-implemented)
- [Technology Stack](#technology-stack)
- [Architecture Overview](#architecture-overview)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Test Accounts](#test-accounts)
- [API Documentation](#api-documentation)
- [AI Usage Disclosure](#ai-usage-disclosure)
- [Testing and Verification](#testing-and-verification)
- [Deployment](#deployment)
- [Limitations](#limitations)

---

## Features Implemented

| Feature | Status | Implementation Notes |
| --- | --- | --- |
| Fan registration & login | **Implemented** | `POST /api/auth/signup` and `POST /api/auth/login` with `bcryptjs` password hashing and JWT sessions. |
| Fan / admin authorization | **Implemented** | Server-side `authenticate`, `requireFan`, and `requireAdmin` middleware; admins provisioned via CLI (`npm run auth:create-admin`). |
| Live cricket scoreboard | **Implemented** | Real-time runs, wickets, overs (legal balls only), current run rate (CRR), batting/bowling stats, and recent deliveries. |
| Persistent ball-by-ball storage | **Implemented** | Transactional PostgreSQL writes (`SELECT ... FOR UPDATE`), monotonic `seq` per match, and `idempotency_key` deduplication. |
| Continuous demo match simulator | **Implemented** | Always-live `demo` match loop with PostgreSQL advisory locking (`pg_try_advisory_lock`) and match-cycle isolation (`cycle_id`). |
| Sequence-based event recovery | **Implemented** | `GET /api/matches/:id/balls?since=<seq>` and WebSocket `subscribe` (`lastSeq`) / `?since=<seq>` replay in ascending `seq` order. |
| WebSocket live broadcasting | **Implemented** | Native `ws` hub on `/ws` with match rooms, Origin allowlist validation, 30s heartbeat, and automatic reconnect with backoff + jitter. |
| Interactive historical match replay | **Implemented** | `GET /api/matches/:id/replay` and `MatchReplayCard` with Play/Pause, step controls, `1x`/`2x`/`4x` speed, and cycle/innings selection. |
| Over predictions & scoring | **Implemented** | `0-5`, `6-10`, `11+` run buckets, locked once the first ball of the over is bowled; idempotent settlement (`10` / `3` / `0` pts). |
| Live leaderboard | **Implemented** | Ranked match leaderboard (`GET /api/matches/:id/leaderboard`) with deterministic tie-breaking and `prediction_over_scored` WS updates. |
| Fan chat | **Implemented** | Cursor-paginated approved chat history (`GET /api/chat/:matchId/messages`) and real-time `chat_message` WebSocket broadcasts. |
| Rate limiting & AI moderation | **Implemented** | Fixed-window rate limiters (e.g., 5 chat messages / 10s) and fail-closed AI moderation before persistence/broadcast (`422` rejected, `503` outage). |
| AI ball commentary | **Implemented** | Non-blocking Gemini commentary persisted in `ai_commentary` (1 per `match_id, ball_seq`) with a durable DB retry worker and WS broadcast. |
| Ask the Match | **Implemented** | `POST /api/matches/:id/ask` grounded in PostgreSQL scoreboard, player stats, and recent deliveries, with deterministic fallback and refusal of unsupported questions. |
| Responsive frontend | **Implemented** | Mobile-first Next.js App Router UI with Tailwind CSS v4, lazy-loaded secondary panels, and explicit API/WS status indicators. |
| Redis horizontal WebSocket fan-out | **Planned** | `REDIS_URL` is reserved in environment config, but multi-instance Redis Pub/Sub fan-out is not yet implemented. |

---

## Technology Stack

Versions verified from workspace `package.json` files:

| Layer | Technologies & Versions | Workspace |
| --- | --- | --- |
| Frontend | Next.js `16.5.3`, React `19.3.1`, TypeScript `^5.9.3`, Tailwind CSS `^4.3.5`, Lucide React `^1.96.0` | `apps/web` (`@krikbuzz/web`) |
| Backend | Node.js `>=20.0.0`, Express `^5.3.0`, `ws` `^8.23.4`, Zod `^4.6.7`, Helmet `^9.0.0`, Pino `^10.4.0` | `apps/server` (`@krikbuzz/server`) |
| Auth & Security | `bcryptjs` `^3.0.3`, `jsonwebtoken` `^9.0.3`, `cors` `^2.8.6` | `apps/server` |
| Database | PostgreSQL (`pg` `^8.23.1`) hosted on Supabase | `database/`, `apps/server/src/db/` |
| Shared Contracts | TypeScript `^5.9.3` (API DTOs, cricket domain types, WebSocket discriminated unions) | `packages/shared` (`@krikbuzz/shared`) |
| Testing | Vitest `^5.1.2`, Supertest `^7.3.2`, Testing Library / jsdom | `apps/server/tests/`, `apps/web/tests/` |

---

## Architecture Overview

KrikBuzz Live is an npm-workspaces monorepo separating the Next.js frontend (`apps/web`), Express + WebSocket backend (`apps/server`), shared TypeScript contracts (`packages/shared`), and SQL migrations/seed (`database/`).

In production, the frontend is hosted on **Vercel**, the persistent Node.js HTTP/WebSocket server runs on **Render**, and state is stored in **Supabase PostgreSQL**.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams, database ERDs, WebSocket replay handshakes, cricket scoring rules, AI pipelines, and trade-offs.

---

## Getting Started

### Prerequisites

- **Node.js** `>= 20.0.0` and **npm** `>= 10.0.0`
- **PostgreSQL** (Supabase project or local PostgreSQL instance)
- Optional: **Google Gemini API key** (`GEMINI_API_KEY`) for AI commentary, moderation, and Ask the Match

### 1. Install Dependencies

```bash
git clone https://github.com/TRIBHARGAV/krikbuzz-live.git
cd krikbuzz-live
npm install
```

### 2. Configure Environment

Copy the root template to `.env` (and optionally `apps/web/.env.example` to `apps/web/.env.local`):

```bash
cp .env.example .env
```

Set `DATABASE_URL` and `JWT_SECRET` in `.env` (see [Environment Variables](#environment-variables)).

### 3. Run Database Migrations & Seed Demo Data

```bash
npm run db:migrate
npm run db:seed
```

- `db:migrate` applies `database/migrations/001_initial_schema.sql` through `005_match_cycles.sql` idempotently and records them in `schema_migrations`.
- `db:seed` idempotently inserts the `demo` match, cycle `1` innings (`Metro Strikers` vs `Coastal Titans`), and 12 demo players.

### 4. Start Development Servers

```bash
npm run dev
```

This starts:
- Next.js frontend on `http://localhost:3000` (with `/api/*` rewrite proxy to `API_PROXY_TARGET`, defaulting to `http://localhost:4000`)
- Express + WebSocket backend on `http://localhost:4000` (`/api/*` and `/ws`)

To run workspaces individually:

```bash
npm run dev:server
npm run dev:web
```

### 5. Build for Production

```bash
npm run build
```

---

## Environment Variables

### Backend & Root (`.env.example`)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production`. |
| `PORT` | No | `4000` | Port for the Express HTTP and WebSocket server (`0.0.0.0`). |
| `CLIENT_URL` | No | `http://localhost:3000` | Comma-separated allowed CORS and WebSocket `Origin` URLs. |
| `DATABASE_URL` | Yes (DB ops) | — | PostgreSQL connection string (`postgres://` or `postgresql://`). |
| `DATABASE_SSL` | No | `auto` | `auto` (disabled for localhost, `{ rejectUnauthorized: false }` for remote), `true`, or `false`. |
| `DB_POOL_MAX` | No | `10` | Maximum `pg` connection pool size (`1`–`50`). |
| `JWT_SECRET` | Yes (Auth / Prod) | — | Signing secret for JWTs (minimum 32 chars required in `production`). |
| `JWT_EXPIRES_IN` | No | `7d` | JWT expiration duration (e.g., `15m`, `1h`, `7d`). |
| `SIMULATOR_AUTO_START` | No | `false` | Set `'true'` on a persistent worker to run the continuous `demo` match simulator. |
| `SIMULATOR_INTERVAL_MS` | No | `3000` | Simulator delivery interval in milliseconds (`100`–`60000`). |
| `SIMULATOR_MAX_OVERS` | No | `20` | Overs per innings before innings/match transition (`1`–`50`). |
| `REDIS_URL` | No | — | Reserved for future horizontal WebSocket fan-out (not currently wired). |
| `GEMINI_API_KEY` | No (AI features) | — | Server-only Google Gemini API key. Never exposed to the frontend. |
| `GEMINI_MODEL` | No | `gemini-2.5-flash` | Gemini model name for commentary, moderation, and Q&A. |
| `GEMINI_MODERATION_TIMEOUT_MS` | No | `5000` | Moderation request timeout in milliseconds (`500`–`30000`). |
| `MODERATION_FALLBACK_URL` | No | — | Optional OpenAI-compatible chat-completions endpoint used when Gemini moderation is unavailable. |
| `MODERATION_FALLBACK_API_KEY` | No | — | Server-only bearer key for the optional fallback moderation provider. |
| `MODERATION_FALLBACK_MODEL` | No | `llama-3.1-8b-instant` | Model identifier for the optional fallback moderation provider. |

### Frontend (`apps/web/.env.example`)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | Prod (Vercel) | — | Public HTTPS base URL of the Express backend (e.g. `https://krikbuzz-live-55d1.onrender.com`). |
| `NEXT_PUBLIC_WS_URL` | Prod (Vercel) | — | Public WSS URL of the WebSocket endpoint (e.g. `wss://krikbuzz-live-55d1.onrender.com/ws`). |
| `API_PROXY_TARGET` | No | `http://localhost:4000` | Server-side Next.js rewrite target for relative `/api/*` requests. |

### Test Isolation

When `NODE_ENV=test`, [apps/server/src/config/env.ts](./apps/server/src/config/env.ts) loads `.env.test.local` / `.env.test` first and prefers `TEST_DATABASE_URL` over `DATABASE_URL`. Destructive backend integration tests require a local PostgreSQL host (`localhost`, `127.0.0.1`, or `::1`) so they never mutate a remote production database.

---

## Test Accounts

No hardcoded default passwords or pre-seeded demo user accounts are shipped in the repository.

- **Fan accounts:** Create via the UI at `/signup` or `POST /api/auth/signup`. Signup always assigns `role: "fan"`.
- **Admin accounts:** Provisioned exclusively via the operator CLI (never over HTTP):

```bash
ADMIN_EMAIL="admin@example.com" \
ADMIN_PASSWORD="StrongAdminPassword123!" \
ADMIN_NAME="Match Operator" \
npm run auth:create-admin
```

---

## API Documentation

### REST Endpoints (`/api/*`)

| Method & Path | Auth | Rate Limit | Description |
| --- | --- | --- | --- |
| `GET /api/health` | Public | — | Returns `200` `{"status":"ok"}`. |
| `GET /api/health/simulator` | Public | — | Non-sensitive simulator, advisory lock, and moderation provider diagnostics. |
| `POST /api/auth/signup` | Public | 20 / 15m (IP) | Register a fan account (`name`, `email`, `password`). Returns `201` + JWT. |
| `POST /api/auth/login` | Public | 30 / 15m (IP) | Authenticate user. Returns `200` + JWT. |
| `GET /api/matches` | Public | — | List all matches with current status and innings summary. |
| `GET /api/matches/:id` | Public | — | Match details and innings metadata (`404` if missing). |
| `GET /api/matches/:id/balls?since=<seq>` | Public | — | Deliveries for `:id` with `seq > since` in ascending order (`{"balls":[...]}`). |
| `GET /api/matches/:id/scorecard` | Public | — | Active-cycle scoreboard, innings summaries, batting/bowling cards, and recent balls. |
| `GET /api/matches/:id/players` | Public | — | Match squads with persisted active-cycle batting and bowling statistics. |
| `GET /api/matches/:id/replay` | Public | — | Historical persisted deliveries grouped by cycle and innings for replay. |
| `GET /api/matches/:id/leaderboard` | Public | — | Paginated match prediction leaderboard (`rank`, `totalPoints`, `scoredCount`). |
| `POST /api/matches/:id/predictions` | Fan JWT | 30 / 1m (User) | Submit over prediction (`inningsNumber`, `overNumber`, `bucket`). |
| `POST /api/predictions` | Fan JWT | 30 / 1m (User) | Alternate prediction submission route accepting `matchId` in body. |
| `GET /api/predictions/me` | Fan JWT | — | Current user's predictions (`?matchId=` optional). |
| `GET /api/predictions/:matchId/over/:inningsNumber/:overNumber` | Public | — | Predictions for a specific over. |
| `GET /api/predictions/:matchId/stats` | Public | — | Aggregate bucket counts for a match/over. |
| `POST /api/predictions/:matchId/score` | Admin JWT | — | Settle pending predictions for a completed over. |
| `GET /api/matches/:id/chat` | Public | — | Alias for cursor-paginated approved chat messages (`?limit=&before=`). |
| `POST /api/matches/:id/chat` | Fan JWT | 5 / 10s (User) | Submit chat message; moderated synchronously before persistence (`201`, `422`, `503`). |
| `GET /api/chat/:matchId/messages` | Public | — | Cursor-paginated approved chat messages (`moderation_status = 'approved'`). |
| `POST /api/chat/:matchId/messages` | Fan JWT | 5 / 10s (User) | Submit chat message (canonical chat route). |
| `GET /api/chat/:matchId/stats` | Public | — | Match chat counts (`approvedCount`, `totalCount`, `uniqueParticipants`). |
| `POST /api/matches/:id/ask` | Fan JWT | 15 / 1m (User) | Grounded Q&A over current match statistics (`{"answer":"..."}`). |
| `POST /api/matches/:id/simulate` | Admin JWT | — | Admin-only simulation action (`tick`, `start`, `stop`). |

### WebSocket Protocol (`/ws`)

- **Connect:** `ws(s)://<host>/ws` (optional `?matchId=<id>&since=<seq>` auto-subscribes on connect).
- **Client messages (Zod-validated):**
  - `subscribe` (`matchId`, optional `lastSeq`)
  - `unsubscribe` (`matchId`)
  - `ping` (optional `clientTime`)
- **Server messages:** `connected`, `subscribed`, `ball_delivery`, `ball_commentary`, `replay_complete`, `match_status`, `prediction_over_scored`, `chat_message`, `pong`, `error`.

---

## AI Usage Disclosure

Google Gemini (`@google/genai` REST API via `fetch` in `apps/server/src/ai/`) is used in three places, strictly server-side:

1. **AI Ball Commentary (`commentary.service.ts`):** Generates a single-line commentary note from the committed ball payload and match context. Runs asynchronously after PostgreSQL commit so it never delays ball persistence or WebSocket delivery. Failed balls are recovered by a background DB retry worker (`recoverMissingBallCommentary`).
2. **Chat Moderation (`moderation.service.ts`):** Evaluates fan chat messages before public visibility or WebSocket broadcast. **Fail-closed:** if Gemini (and any configured fallback provider) is unavailable or times out, the API returns HTTP `503 MODERATION_UNAVAILABLE` and never approves unmoderated messages. Disallowed messages return HTTP `422 CHAT_MESSAGE_REJECTED`.
3. **Ask the Match (`askMatch.service.ts`):** Answers fan questions using only PostgreSQL scoreboard, player stats, and recent deliveries wrapped in `<GROUNDED_MATCH_DATA>` delimiters. Unsupported questions (e.g. weather, external career stats) are refused, and deterministic PostgreSQL fallback answers handle common queries (top scorer, score, CRR, recent balls) if Gemini quota is exhausted.

All scores, overs, wickets, run rates, prediction points, and leaderboard ranks are computed **deterministically** from PostgreSQL records without AI involvement.

---

## Testing and Verification

### Run Tests

```bash
# Backend unit + integration tests (isolated local PostgreSQL required for integration suites)
TEST_DATABASE_URL="postgresql://postgres@127.0.0.1:5432/krikbuzz_test" \
  npm --workspace=@krikbuzz/server exec vitest -- run --no-file-parallelism

# Frontend unit tests
npm test --workspace=@krikbuzz/web

# Typecheck, lint, and production build across all workspaces
npm run typecheck
npm run lint
npm run build
```

### Latest Verified Results

- **Backend (`@krikbuzz/server` against `krikbuzz_test`):** **35/35** test files passed, **145/145** tests passed, **0** skipped, **0** failed.
- **Frontend (`@krikbuzz/web`):** **6/6** test files passed, **30/30** tests passed, **0** failed.
- **Typecheck / Lint / Production Build:** **PASS** across `@krikbuzz/shared`, `@krikbuzz/server`, and `@krikbuzz/web`.

---

## Deployment

KrikBuzz Live uses a three-service production topology:

1. **Frontend (Vercel):** Deploys `apps/web` (`https://web-iota-pied-56.vercel.app`). Requires `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL` set in Vercel **Production** environment variables before build.
2. **Backend (Render):** Persistent Node.js web service (`https://krikbuzz-live-55d1.onrender.com`) running `npm run build --workspace=@krikbuzz/shared && npm run build --workspace=@krikbuzz/server` and `npm run start --workspace=@krikbuzz/server`. Binds `0.0.0.0:$PORT`, serves both `/api/*` and `/ws`, and runs the continuous `demo` simulator when `SIMULATOR_AUTO_START=true`.
3. **Database (Supabase PostgreSQL):** Persistent managed PostgreSQL database storing schema migrations `001`–`005`, match/ball ledgers, users, predictions, chat, and AI commentary.

---

## Limitations

- **Single-instance WebSocket & rate-limit state:** `WebSocketHub` rooms, `rateLimit.ts` fixed-window counters, and the in-memory AI commentary queue live in a single Node.js process. `REDIS_URL` is validated in config but Redis Pub/Sub horizontal fan-out is **not implemented**.
- **Single active simulator target:** The continuous simulator (`BallSimulator`) is designed around the `demo` match using PostgreSQL advisory locks.
- **Load testing scope:** Automated tests include a local multi-client WebSocket load test (`ws50Clients.load.test.ts`), not an internet-scale distributed benchmark.
