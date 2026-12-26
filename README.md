# Krikbuzz Live

**Krikbuzz Live** is a mobile-first, real-time cricket match centre engineered to deliver low-latency ball-by-ball updates, live fan engagement, and AI-assisted match insights for large concurrent audiences.

> **Current Stage:** **Module 08 — AI Ball Commentary, Ask the Match & AI Moderation** (Complete alongside Modules 01–07).
> Redis Pub/Sub horizontal scaling, AI innings summaries, offline PWA scorecard, voice Q&A, and wicket push notifications are deferred to Modules 09+.

---

## Table of Contents

- [Project Overview](#project-overview)
- [Problem Statement](#problem-statement)
- [Current Implementation Status](#current-implementation-status)
- [Technology Stack](#technology-stack)
- [Folder Structure](#folder-structure)
- [Prerequisites](#prerequisites)
- [Installation Instructions](#installation-instructions)
- [Supabase Setup & Environment Configuration](#supabase-setup--environment-configuration)
- [Database Migrations & Seed Data](#database-migrations--seed-data)
- [Database Schema & Key Constraints](#database-schema--key-constraints)
- [Development Commands](#development-commands)
- [Testing Instructions](#testing-instructions)
- [API Documentation](#api-documentation)
- [Feature Implementation Checklist](#feature-implementation-checklist)
- [Deployment Plan](#deployment-plan)
- [Test Logins](#test-logins)
- [AI Usage Log](#ai-usage-log)

---

## Project Overview

Krikbuzz Live is structured as a TypeScript monorepo using npm workspaces (`apps/web`, `apps/server`, and `packages/shared`). It separates the Next.js frontend shell from the Express + Node.js HTTP/WebSocket backend while sharing strongly typed domain and API contracts through `@krikbuzz/shared`.

- **Module 01 (Foundation):** Strict TypeScript, Zod env validation, Express 5 API (`GET /api/health`), Next.js light-mode Match Centre shell, and Vitest + Supertest health tests.
- **Module 02 (Database Architecture):** Resolved the Zod dependency vulnerability (`zod@^4.6.7`), added a `pg` PostgreSQL pool configured for Supabase (`apps/server/src/db/`), authored versioned SQL migrations (`database/migrations/001_initial_schema.sql`), added an idempotent demo seed (`database/seed.sql` + `apps/server/src/db/seed.ts`), and implemented parameterized repositories (`apps/server/src/repositories/`).

---

## Problem Statement

Live sports platforms face sudden traffic spikes during high-leverage moments (final overs, wickets, chases). Polling-heavy architectures waste bandwidth, drop updates during mobile network blips, and struggle to keep chat, predictions, and commentary synchronized across horizontally scaled API nodes.

Krikbuzz Live is being built incrementally to solve this with:
- Persistent PostgreSQL storage for matches, innings, monotonic ball sequences, predictions, moderated chat, and AI commentary.
- Persistent WebSocket delivery paired with monotonic ball sequence numbers for missed-event replay.
- Redis Pub/Sub fan-out across stateless API instances.
- Decoupled background AI processing so commentary, moderation, and match Q&A never block the ball-delivery hot path.

---

## Current Implementation Status

**Implemented (Modules 01, 02 & 03):**
- Monorepo setup with `npm` workspaces and shared `@krikbuzz/shared` domain/API contracts.
- Express backend with separated `app.ts` and `server.ts` (graceful `SIGINT`/`SIGTERM` shutdown draining HTTP & PostgreSQL connections).
- `GET /api/health` returning HTTP `200` and exact JSON `{"status":"ok"}`.
- Next.js light-mode frontend shell (`:3000`) with development `/api/*` rewrite proxy to `:4000`, responsive header, live API connectivity indicator, loading skeleton, empty match state, and error/retry UI.
- Secure Zod `4.6.7` environment validation (`DATABASE_URL`, `DATABASE_SSL`, `DB_POOL_MAX`, `JWT_SECRET`, `JWT_EXPIRES_IN`).
- Supabase PostgreSQL schema (`001_initial_schema.sql`), idempotent demo seed (`database/seed.sql`), and parameterized repositories.
- JWT Authentication (`POST /api/auth/signup`, `POST /api/auth/login`), `bcryptjs` password hashing, reusable `authenticate` and `requireRole` (`fan` / `admin`) middleware, and operator-only `auth:create-admin` bootstrap CLI.

**Requires Upcoming Modules:**
- Live simulator loop, WebSocket broadcasting, HTTP endpoints for match/predictions/chat, Redis Pub/Sub, Gemini AI workers, PWA offline cache, voice Q&A, and push notifications arrive in Modules 04+.

---

## Technology Stack

### Frontend (`apps/web`)
- **Next.js 16** (App Router) & **React 19**
- **TypeScript** (`strict: true`)
- **Tailwind CSS v4**
- **shadcn/ui** component primitives (`Button`, `Badge`, `Card`, `Skeleton`)
- **Lucide React** icons

### Backend (`apps/server`)
- **Node.js** & **Express.js v5**
- **TypeScript** (`strict: true`)
- **pg** (`node-postgres`) for Supabase PostgreSQL pooling, transactions, and parameterized SQL
- **ws** (installed and reserved for WebSocket upgrade handling in future modules)
- **Zod v4** (`^4.6.7`) for environment validation
- **Helmet** & **CORS** (explicit origin allowlist)
- **dotenv** & **Pino** (`pino-pretty` in development)

### Shared & Tooling
- **npm workspaces** with a single root `package-lock.json`
- **@krikbuzz/shared** private workspace package
- **concurrently**, **Vitest**, **Supertest**, and **ESLint**

---

## Folder Structure

```text
krikbuzz-live/
├── apps/
│   ├── web/
│   │   ├── public/
│   │   └── src/
│   │       ├── app/
│   │       ├── components/
│   │       │   └── ui/
│   │       ├── hooks/
│   │       ├── lib/
│   │       └── types/
│   └── server/
│       ├── src/
│       │   ├── ai/
│       │   ├── config/
│       │   ├── controllers/
│       │   ├── db/
│       │   │   ├── client.ts
│       │   │   ├── errors.ts
│       │   │   ├── migrate.ts
│       │   │   └── seed.ts
│       │   ├── middleware/
│       │   ├── repositories/
│       │   │   ├── aiCommentary.repository.ts
│       │   │   ├── balls.repository.ts
│       │   │   ├── chat.repository.ts
│       │   │   ├── index.ts
│       │   │   ├── innings.repository.ts
│       │   │   ├── matches.repository.ts
│       │   │   ├── predictions.repository.ts
│       │   │   └── users.repository.ts
│       │   ├── routes/
│       │   ├── services/
│       │   ├── simulator/
│       │   ├── utils/
│       │   ├── websocket/
│       │   ├── app.ts
│       │   └── server.ts
│       └── tests/
├── packages/
│   └── shared/
│       └── src/
├── database/
│   ├── migrations/
│   │   └── 001_initial_schema.sql
│   └── seed.sql
├── docs/
├── tests/
│   └── load/
├── .env.example
├── .gitignore
├── ARCHITECTURE.md
├── package.json
└── README.md
```

---

## Prerequisites

- **Node.js**: `>= 20.0.0` (verified on `v24.22.0`)
- **npm**: `>= 10.0.0` (verified on `11.19.1`)
- **Supabase account** (free tier works) for live PostgreSQL persistence

---

## Installation Instructions

1. Enter the project directory:
   ```bash
   cd krikbuzz-live
   ```
2. Install all workspace dependencies from the repository root:
   ```bash
   npm install
   ```

---

## Supabase Setup & Environment Configuration

1. **Create a Supabase Project:**
   - Sign in to [supabase.com](https://supabase.com) and click **New Project**.
   - Choose an organization, project name (e.g., `krikbuzz-live`), strong database password, and closest region.
   - Wait for PostgreSQL provisioning to finish.

2. **Obtain the PostgreSQL Connection String (`DATABASE_URL`):**
   - In the Supabase Dashboard, click **Connect** (top bar) or navigate to **Project Settings -> Database -> Connection string**.
   - Select **URI** (for IPv4 networks, prefer the **Session pooler** URI on port `5432`, e.g. `postgresql://postgres.<project-ref>:[YOUR-PASSWORD]@aws-0-<region>.pooler.supabase.com:5432/postgres`; or use the **Direct connection** URI if your environment supports IPv6).
   - Replace `[YOUR-PASSWORD]` with your database password (URL-encode special characters in the password if needed).

3. **Create your root `.env` file:**
   ```bash
   cp .env.example .env
   ```
   Update `.env` with your real `DATABASE_URL` and a strong `JWT_SECRET` (at least 32 random characters in production):
   ```env
   NODE_ENV=development
   PORT=4000
   CLIENT_URL=http://localhost:3000
   DATABASE_URL=postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
   DATABASE_SSL=auto
   DB_POOL_MAX=10
   JWT_SECRET=replace-with-a-long-random-secret-at-least-32-chars
   JWT_EXPIRES_IN=7d
   ```

> **Security Rules:**
> - Never commit `.env` (it is ignored by `.gitignore`).
> - Never place `DATABASE_URL`, `JWT_SECRET`, or any Supabase service-role key in `apps/web` or `NEXT_PUBLIC_*` environment variables.
> - `JWT_SECRET` is mandatory in `production` (startup fails fast if missing or `< 32` characters) and required by all auth endpoints/middleware (returning `503 AUTH_NOT_CONFIGURED` if unset, never falling back to a hardcoded secret).

---

## Database Migrations & Seed Data

Once `DATABASE_URL` is set in root `.env`:

1. **Run migrations:**
   ```bash
   npm run db:migrate
   ```
   This creates `schema_migrations` if needed and executes `database/migrations/001_initial_schema.sql` inside a transaction (already-applied files are skipped idempotently).

2. **Seed demo match data:**
   ```bash
   npm run db:seed
   ```
   This executes `database/seed.sql` inside a transaction to insert:
   - The `demo` match (`id = 'demo'`, `status = 'scheduled'`, `current_innings = 1`).
   - Initial `innings` rows `1` and `2` (`total_runs = 0`, `wickets = 0`, `legal_balls = 0`).
   - 12 fictional demo players across `Metro Strikers` and `Coastal Titans`.
   - Running `npm run db:seed` multiple times is safe (`ON CONFLICT ... DO NOTHING`) and creates zero duplicates.

*(Alternative: You can also paste `database/migrations/001_initial_schema.sql` followed by `database/seed.sql` into the Supabase Dashboard **SQL Editor**.)*

---

## Database Schema & Key Constraints

| Table | Purpose | Key Constraints & Indexes |
| --- | --- | --- |
| `users` | Fan and admin accounts (`role`: `'fan' \| 'admin'`) | `UNIQUE (email)`, `updated_at` trigger |
| `matches` | Match state with stable `'demo'` ID | `PRIMARY KEY (id TEXT)`, `status` check, `updated_at` trigger |
| `players` | Fictional/match roster players | `UNIQUE (name, team)`, `idx_players_team` |
| `innings` | Per-innings score, wickets, and legal balls | `FK match_id`, `UNIQUE (match_id, innings_number)`, `idx_innings_match_id` |
| `balls` | Permanent ball-by-ball ledger | `UNIQUE (match_id, seq)`, wide/no-ball `is_legal_delivery = FALSE` check, `idx_balls_match_id`, `idx_balls_innings_id`, `idx_balls_seq`, `idx_balls_match_seq` |
| `predictions` | Fan over predictions (`'0-5'`, `'6-10'`, `'11+'`, `status`: `'pending' \| 'scored'`, `scored_at`) | `UNIQUE (match_id, user_id, innings_number, over_number)`, indexes on `(match_id, innings_number, over_number)`, `(match_id, user_id)`, and `(match_id, innings_number, over_number, status)` |
| `chat_messages` | Match fan chat + moderation status | `FK match_id`, `FK user_id`, `idx_chat_messages_match_created` |
| `ai_commentary` | Stored AI commentary per delivery | `UNIQUE (match_id, ball_seq)`, composite `FK (match_id, ball_seq) -> balls(match_id, seq)` |

### Monotonic Sequence Numbers Across Simulator Loops

- `balls.seq` is an integer that increases strictly monotonically per `match_id` and is protected by `UNIQUE (match_id, seq)`.
- When the future demo simulator finishes a match loop and starts a fresh cycle, it **never resets `seq` to `1`**; instead, it queries `getLatestBallSeq('demo')` (`MAX(seq)`) and continues from `maxSeq + 1` (while resetting match/innings counters cleanly if needed).
- This guarantees historical ball records remain preserved, `seq > lastSeq` WebSocket replay never collides across cycles, and `ai_commentary` retains unique `(match_id, ball_seq)` keys.

---

## Development Commands

Run all commands from the repository root:

| Command | Description |
| --- | --- |
| `npm run dev` | Starts both Next.js (`:3000`) and Express (`:4000`) concurrently |
| `npm run dev:web` | Starts only the Next.js frontend dev server on port `3000` |
| `npm run dev:server` | Starts only the Express API dev server on port `4000` |
| `npm run db:migrate` | Applies pending SQL migrations in `database/migrations/` |
| `npm run db:seed` | Seeds the `demo` match, initial innings, and sample players idempotently |
| `npm run auth:create-admin` | Creates an `admin` account via explicit `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` env vars |
| `npm run build` | Builds `@krikbuzz/shared`, `@krikbuzz/server`, and `@krikbuzz/web` in dependency order |
| `npm run start` | Runs compiled production builds for web (`:3000`) and server (`:4000`) |
| `npm run typecheck` | Runs `tsc --noEmit` across all workspaces |
| `npm run lint` | Runs ESLint across all workspaces |
| `npm run test` | Runs backend Vitest suite (unit tests + conditional Supabase integration tests) |

---

## Testing Instructions

Run the automated backend test suite from the root directory:

```bash
npm run test
```

- **Always-run tests (no external credentials required):**
  - `tests/health.test.ts`: Module 01 HTTP health, 404, malformed JSON, and secret/stack non-leakage checks.
  - `tests/database.unit.test.ts`: Zod env & `DATABASE_URL` validation, SSL resolution, missing-DB guardrails, SQL schema & seed contract assertions, seed transaction idempotency, repository parameterized queries, wide/no-ball legal delivery invariants, and PostgreSQL `23505` unique constraint error mapping.
- **Live Supabase integration tests (`tests/database.integration.test.ts`):**
  - Automatically skipped (`describe.skipIf(!isDatabaseConfigured())`) when `DATABASE_URL` is unset so test runs never fake passing DB checks.
  - Runs automatically once `DATABASE_URL` is configured in `.env`.

---

## API Documentation

### `GET /api/health`

Checks API server availability.

- **URL:** `/api/health` (`http://localhost:4000/api/health` or `http://localhost:3000/api/health`)
- **Status:** `200 OK`
- **Response Body:**
  ```json
  {
    "status": "ok"
  }
  ```

### `POST /api/auth/signup`

Registers a new public user account (always assigned the `fan` role regardless of request body).

- **Request Body:**
  ```json
  {
    "email": "fan@example.com",
    "password": "SecurePassword123!",
    "name": "Cricket Fan"
  }
  ```
- **Responses:**
  - `201 Created`:
    ```json
    {
      "token": "<JWT_TOKEN>",
      "user": {
        "id": "<UUID>",
        "email": "fan@example.com",
        "name": "Cricket Fan",
        "role": "fan"
      }
    }
    ```
  - `400 Bad Request` (`VALIDATION_ERROR`) for invalid email, short password (`< 8`), or invalid name.
  - `409 Conflict` (`DUPLICATE_EMAIL`) if the email is already registered.

### `POST /api/auth/login`

Authenticates an existing user and returns a signed HS256 JWT.

- **Request Body:**
  ```json
  {
    "email": "fan@example.com",
    "password": "SecurePassword123!"
  }
  ```
- **Responses:**
  - `200 OK`: Same `{ "token", "user" }` contract as signup.
  - `401 Unauthorized` (`INVALID_CREDENTIALS`): Returned uniformly for unknown email or incorrect password.

### JWT Authentication Flow & Role-Based Authorization

1. Client includes the signed token on protected requests:
   ```http
   Authorization: Bearer <JWT_TOKEN>
   ```
2. `authenticate` (`apps/server/src/middleware/auth.ts`) verifies the JWT signature and expiration using `JWT_SECRET`, extracts `{ sub, role }`, and populates `req.user = { id, role }`. Missing, invalid, or expired tokens return `401`.
3. `requireRole(...allowedRoles)` enforces RBAC (`401` if unauthenticated, `403` if authenticated without permission):
   - `requireFan` (`fan` or `admin`): Used by `POST /api/predictions` and `GET /api/predictions/me` (and prepared for fan chat submission).
   - `requireAdmin` (`admin` only): Used by `POST /api/predictions/:matchId/score` (and prepared for match simulator controls).

### Over-by-Over Prediction API & Scoring Rules (Module 06, Stage 6.1)

- **Endpoints:**
  - `POST /api/predictions` (`authenticate`, `requireFan`): Submit `{ matchId, inningsNumber, overNumber, bucket }` (`'0-5'`, `'6-10'`, `'11+'`). Locked once the over starts (`409 OVER_LOCKED`) and restricted to one prediction per `(match_id, user_id, innings_number, over_number)` (`409 DUPLICATE_PREDICTION`).
  - `GET /api/predictions/me?matchId=<id>` (`authenticate`, `requireFan`): Authenticated user's prediction history for a match.
  - `GET /api/predictions/:matchId/over/:inningsNumber/:overNumber`: Predictions submitted for a specific match over.
  - `GET /api/predictions/:matchId/stats`: Aggregate prediction counts by bucket, pending/scored counts, and total points awarded.
  - `GET /api/predictions/:matchId/leaderboard?limit=50&offset=0`: Paginated match leaderboard (`limit` 1–100, `offset` >= 0) with deterministic tie-breaking (`total_points DESC`, `scored_predictions_count DESC`, earliest prediction `MIN(created_at) ASC`, `user_id ASC`) exposing only safe public fields (`rank`, `userId`, `name`, `totalPoints`, `predictionsCount`, `scoredPredictionsCount`).
  - `POST /api/predictions/:matchId/score` (`authenticate`, `requireAdmin`): Score a completed over from persisted `balls` data (also triggered automatically by `BallSimulator` on over completion). Emits `prediction_over_scored` to the `/ws` match room once and only once after transaction commit when `scoredCount > 0`.
- **Scoring Specification:**
  - Actual over runs (`SUM(total_runs)` from `balls`): `0–5` -> `'0-5'`, `6–10` -> `'6-10'`, `11+` -> `'11+'`.
  - **Exact match:** `10` points.
  - **Adjacent bucket** (`'0-5'` ↔ `'6-10'`, `'6-10'` ↔ `'11+'`): `3` points.
  - **Non-adjacent:** `0` points.
  - Scoring updates only rows with `status = 'pending'` inside a `SELECT ... FOR UPDATE` transaction, guaranteeing points can never be awarded twice.

### Secure Admin Bootstrap (Operator-Only)

Public signup never grants `admin` privileges and no default admin password exists. To create the initial admin safely from a trusted terminal with `DATABASE_URL` configured:

```bash
ADMIN_EMAIL="admin@krikbuzz.example" \
ADMIN_PASSWORD="ReplaceWithStrongPassword12PlusChars!" \
ADMIN_NAME="Match Admin" \
npm run auth:create-admin
```

*(Pass `ADMIN_ALLOW_PROMOTE=true` only if intentionally promoting an existing user and rotating their password.)*

### Standard Error Response Format

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Cannot GET /api/unknown"
  }
}
```

---

## Feature Implementation Checklist

### Foundation, Database & Auth (Modules 01–03)
- [x] Monorepo workspaces (`apps/web`, `apps/server`, `packages/shared`)
- [x] Strict TypeScript, ESLint, and Zod `4.6.7` environment validation
- [x] Express application shell with Helmet, CORS, Pino logging, 404/error handlers, and graceful shutdown
- [x] `GET /api/health` endpoint (`{"status":"ok"}`)
- [x] Next.js light-mode Match Centre UI shell with dynamic API health status, loading skeleton, empty match state, and retry action
- [x] Supabase PostgreSQL pool, transaction helper, and explicit unconfigured-DB guardrails
- [x] SQL migrations (`001_initial_schema.sql`) for all 8 tables, constraints, and indexes
- [x] Idempotent demo seed (`seed.sql` + `seed.ts`)
- [x] Parameterized backend repositories (`users`, `matches`, `innings`, `balls`, `predictions`, `chat`, `ai_commentary`)
- [x] Authentication (`POST /api/auth/signup`, `POST /api/auth/login`), `bcryptjs` hashing, HS256 JWT middleware, `fan`/`admin` RBAC guards, and `auth:create-admin` bootstrap CLI
- [x] Cricket scoring engine, transactional delivery persistence (`002_delivery_idempotency.sql`), always-live `demo` simulator, and match/scorecard/balls/players read APIs
- [x] WebSocket hub (`/ws`), Zod client message validation, post-commit `ball_delivery` broadcasting, and gap-free `lastSeq` replay handover (`replay_complete`)
- [x] Frontend `useMatchSocket` hook (`lastSeq` recovery, exponential backoff + jitter, offline/online handling) and Live Match Centre scoreboard, ball-by-ball feed, and persisted player stats UI
- [x] Unit, live Supabase integration, and E2E tests across Modules 01–05 (including `module05.e2e.integration.test.ts` and frontend `matchCentre.unit.test.tsx`)

### Product Roadmap (Upcoming Modules)
- [x] 1. Authentication with fan and admin roles (Backend API, JWT & RBAC, and frontend `/login` + `/signup` session UI complete)
- [x] 2. Live cricket scoreboard (REST scorecard/players + live WebSocket updates)
- [x] 3. Continuous ball-by-ball simulator
- [x] 4. WebSocket-based real-time broadcasting
- [x] 5. Sequence-based missed-ball recovery
- [x] 6. Over-by-over predictions (Backend API, locking, idempotent scoring, and frontend prediction + My Predictions UI complete)
- [x] 7. Live leaderboard (Backend ranked/paginated API, `prediction_over_scored` WS event, and frontend paginated leaderboard UI complete)
- [x] 8. Real-time fan chat (Cursor-paginated REST history, `chat_message` WS broadcast, and `FanChatCard` UI complete)
- [x] 9. AI chat moderation (Fail-closed Gemini moderation returning `422` on rejection and `503` on outage complete)
- [x] 10. AI-generated ball commentary (Async post-commit Gemini commentary saved idempotently to `ai_commentary` + `ball_commentary` WS broadcast)
- [x] 11. Grounded AI match question answering (`POST /api/matches/:id/ask` + `AskMatchCard` UI grounded in PostgreSQL stats)
- [ ] 12. Redis Pub/Sub for horizontal scaling
- [ ] 13. AI innings summaries
- [ ] 14. Offline PWA scorecard
- [ ] 15. Voice-based match questions
- [ ] 16. Wicket push notifications

---

## Deployment Plan (Module 10 — Production Deployment Preparation)

In local development, `apps/web/next.config.ts` rewrites relative HTTP requests from `/api/*` (`:3000`) to Express (`:4000`).

In production, **Next.js / Vercel HTTP rewrites do NOT proxy WebSocket (`Upgrade`) handshakes**, and **serverless functions cannot maintain a continuous 3-second ball simulator timer**. Deploy using a split-origin or reverse-proxy topology:

### 1. Frontend Deployment (Vercel — `@krikbuzz/web`)
- **Framework Preset:** Next.js (monorepo build from root or `apps/web` with shared workspace build):
  - Build command: `npm run build --workspace=@krikbuzz/shared && npm run build --workspace=@krikbuzz/web`
  - Install command: `npm install`
- **Frontend Environment Variables (Public Only — never put backend secrets here):**
  - `NEXT_PUBLIC_API_URL=https://<your-backend-domain>` (used by `apps/web/src/lib/api.ts`)
  - `NEXT_PUBLIC_WS_URL=wss://<your-backend-domain>/ws` (used by `apps/web/src/lib/matchState.ts`)
  - Optional (if using server-side HTTP rewrite instead of `NEXT_PUBLIC_API_URL`): `API_PROXY_TARGET=https://<your-backend-domain>`

### 2. Backend Deployment (Persistent Node.js Host — `@krikbuzz/server`)
Deploy `@krikbuzz/server` on a persistent container/VM host supporting long-lived Node.js processes and WebSocket `Upgrade` connections (e.g., Render, Railway, Fly.io, ECS, or a systemd-managed VM).
- **Build command:** `npm run build --workspace=@krikbuzz/shared && npm run build --workspace=@krikbuzz/server`
- **Start command:** `npm run start --workspace=@krikbuzz/server` (`node dist/server.js`)
- **Required Backend Environment Variables:**
  - `NODE_ENV=production`
  - `PORT=4000` (or platform-injected `PORT`)
  - `CLIENT_URL=https://<your-vercel-domain>` (comma-separated origins allowed for CORS and WebSocket `Origin` validation)
  - `DATABASE_URL=postgresql://...` (Supabase PostgreSQL connection string; `DATABASE_SSL=auto` enables SSL automatically for non-localhost hosts)
  - `JWT_SECRET=<at-least-32-char-random-secret>` (enforced by Zod in production)
  - `JWT_EXPIRES_IN=7d`
  - `SIMULATOR_AUTO_START=true` (on the designated simulator worker; PostgreSQL `pg_try_advisory_lock` prevents duplicate `'demo'` loops)
  - `SIMULATOR_INTERVAL_MS=3000`
  - `SIMULATOR_MAX_OVERS=20`
  - `GEMINI_API_KEY=<server-only-gemini-key>`
  - `GEMINI_MODEL=gemini-2.5-flash`
  - `GEMINI_MODERATION_TIMEOUT_MS=5000`

### 3. Database Migrations (Supabase PostgreSQL)
- Run migrations safely before/during release without resetting or deleting existing production data:
  ```bash
  npm run db:migrate
  ```
- Seed initial `'demo'` match/players only on an empty database (`ON CONFLICT DO NOTHING`):
  ```bash
  npm run db:seed
  ```

### 4. Health Endpoints & Post-Deploy Smoke Tests
- `GET https://<backend>/api/health` -> `200 OK` with `{"status":"ok"}`
- `GET https://<backend>/api/health/simulator` -> `200 OK` with `{ autoStartEnabled, simulator: { running, lockHeld, lastSeq, ... } }`
- `GET https://<backend>/api/matches/demo/scorecard` -> `200 OK` with live innings/scorecard
- `WSS wss://<backend>/ws` -> connects and receives `connected` + `ball_delivery` events on `'demo'`

---

## Test Logins

> **Pending:** Authentication with `fan` and `admin` roles is not implemented in Modules 01–02 and will be documented here once the auth module is built.

---

## AI Usage Log

| Module | Usage | Human Verification |
| --- | --- | --- |
| Module 01 | Assisted with monorepo scaffolding, TypeScript configs, Express error/health boilerplate, Next.js Match Centre UI shell, and documentation | Reviewed all generated configs and code, ran `typecheck`, `lint`, `test`, `build`, and verified live `:3000` and `:4000` endpoints and UI states |
| Module 02 | Assisted with Zod 4.6.7 upgrade, PostgreSQL `pg` pool/migration/seed scaffolding, SQL schema DDL, repository methods, and unit/integration tests | Inspected SQL constraints/indexes, ran `npm audit`, `typecheck`, `lint`, `test`, and `build` |
| Module 03 | Assisted with JWT/bcrypt auth service, Express RBAC middleware, Zod request validators, admin bootstrap CLI, and unit/integration tests | Verified all auth rules, ran `typecheck`, `lint`, `test` (against live Supabase), and `build` |
| Module 04 | Assisted with cricket scoring engine, `002_delivery_idempotency.sql`, `BallSimulator`, match read APIs, and E2E Supabase tests | Verified all delivery rules, transaction rollbacks, advisory locks, and API responses |
| Module 05 (5.1–5.2) | Assisted with `WebSocketHub` (`/ws`), shared WS contracts, `deliveryReplay.service.ts`, post-commit broadcasting, and replay/handover tests | Verified room isolation, rollback non-broadcast, concurrent replay handover, and live Supabase WS tests |
| Module 05 (5.3) | Assisted with `useMatchSocket`, `matchState.ts`, `LiveScoreboardCard`, `WsStatusBadge`, and frontend unit/component tests | Verified live API/WS state transitions, duplicate seq prevention, REST reconciliation, and `typecheck`/`lint`/`test`/`build` |
| Module 05 (5.4) | Assisted with `useMatchSocket` `initialSeq` reconnect hardening, `module05.e2e.integration.test.ts`, and `matchCentre.unit.test.tsx` status/isolation tests | Verified full Simulator -> PostgreSQL -> WS broadcast -> replay -> REST scorecard E2E pipeline, secret scan, and all root checks |
| Module 06 (6.1) | Assisted with `003_prediction_scoring_status.sql`, `prediction.service.ts`, `prediction.validator.ts`, `prediction.controller.ts`, `prediction.routes.ts`, and unit/integration tests | Verified bucket scoring (`10`/`3`/`0`), over locking, concurrent duplicate handling, idempotent scoring, and all root checks |
| Module 06 (6.2) | Assisted with `getLeaderboardPage` deterministic tie-breaking/pagination, `GET /api/predictions/:matchId/leaderboard`, `prediction_over_scored` WS event, and unit/integration tests | Verified ranking, tie-breaking, pagination, single-emit post-commit WS delivery, replay continuity, and all root checks |
| Module 07 (7.1–7.4) | Assisted with `chat_messages` cursor APIs, fail-closed Gemini moderation, `chat_message` WS broadcast, and `FanChatCard` UI | Verified 7-category moderation, `422`/`503` handling, `chat_message` room isolation, 5-viewport UI, and all root checks |
| Module 08 | Assisted with async `commentary.service.ts`, grounded `askMatch.service.ts` (`POST /api/matches/:id/ask`), `ball_commentary` WS event, `AskMatchCard`, and unit/Supabase tests | Verified non-blocking commentary, idempotent `ai_commentary` persistence, grounded Ask the Match, 5/10s chat rate limit, and all root checks |
| Module 09 | Assisted with continuous `demo` simulator cycle reset (`loopOnComplete`), `lockHeld` status, `GET /api/health/simulator`, structured Pino lifecycle logs, and multi-worker advisory lock/continuous loop integration tests | Verified PostgreSQL advisory lock contention/release, continuous cycle reset with monotonic `seq`, `/api/health` + `/api/health/simulator`, and all root checks |

### Simulator Observability (`GET /api/health/simulator`)

- `GET /api/health` remains strictly `{ "status": "ok" }` (`200 OK`).
- `GET /api/health/simulator` exposes `{ autoStartEnabled, simulator: { matchId, running, lockHeld, currentInningsNumber, lastSeq, lastError, deliveriesProcessed } }` without exposing any database or API credentials.
- Enable automatic continuous simulation for `'demo'` on persistent backend workers by setting `SIMULATOR_AUTO_START=true` in `.env`.

### Configuring Gemini Credentials Locally

1. Obtain a Google Gemini API key from Google AI Studio.
2. In your root `.env` (never commit `.env`), set:
   ```env
   GEMINI_API_KEY=your_key_here
   GEMINI_MODEL=gemini-2.5-flash
   GEMINI_MODERATION_TIMEOUT_MS=5000
   ```
3. Restart `npm run dev`. Never place `GEMINI_API_KEY` in `NEXT_PUBLIC_*` variables.
