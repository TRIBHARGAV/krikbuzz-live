# KrikBuzz Live — System Architecture

This document describes the **implemented** architecture of KrikBuzz Live based on the current repository state across `apps/web`, `apps/server`, `packages/shared`, and `database/`. Planned or unimplemented capabilities (such as Redis horizontal fan-out) are explicitly labeled as limitations or future work.

---

## 1. System Overview

KrikBuzz Live is a real-time cricket match centre structured as a TypeScript monorepo (`npm` workspaces):

- **Frontend (`apps/web`, `@krikbuzz/web`):** Next.js 16 App Router client rendering the live Match Centre, authentication pages (`/login`, `/signup`), over predictions, leaderboard, moderated fan chat, AI commentary feed, Ask the Match Q&A, and historical Match Replay.
- **Backend (`apps/server`, `@krikbuzz/server`):** Persistent Express 5 HTTP API and native `ws` WebSocket server sharing a single Node.js `http.Server` on `0.0.0.0:$PORT`, plus an embedded `BallSimulator` for the always-live `demo` match.
- **Shared Contracts (`packages/shared`, `@krikbuzz/shared`):** Compile-time TypeScript types for domain models, REST payloads, and WebSocket discriminated-union messages.
- **Database (`database/`):** Versioned PostgreSQL migrations (`001`–`005`) and idempotent demo seed (`database/seed.sql`) running on Supabase PostgreSQL.

---

## 2. Technology and Deployment Architecture

- **Vercel** hosts the static/SSR Next.js frontend (`https://web-iota-pied-56.vercel.app`) and injects `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL` at build time.
- **Render** hosts the persistent Express + WebSocket Node.js worker (`https://krikbuzz-live-55d1.onrender.com`), which is required because serverless platforms cannot maintain long-lived WebSocket rooms or a continuous 3-second simulator timer.
- **Supabase** provides managed PostgreSQL persistence accessed over `pg` connection pooling.

---

## 3. Overall System Architecture

```mermaid
flowchart TD
    Browser["Browser Client (Desktop / Mobile)"]

    subgraph Vercel["Vercel (Frontend)"]
        Next["Next.js 16 App Router (apps/web)"]
    end

    subgraph Render["Render (Persistent Node.js Service)"]
        Express["Express 5 REST API (/api/*)"]
        Hub["WebSocketHub (/ws)"]
        Sim["BallSimulator (demo match, 3s loop)"]
        AI["AI Services (Moderation, Commentary, Q&A)"]
    end

    subgraph External["External Services"]
        PG["Supabase PostgreSQL"]
        Gemini["Google Gemini API (+ Optional Fallback)"]
    end

    Browser -->|"HTTPS (Page & Assets)"| Next
    Browser -->|"HTTPS REST (/api/*)"| Express
    Browser <-->|"WSS (/ws)"| Hub

    Express --> PG
    Sim -->|"Advisory Lock + TX Commit"| PG
    Sim -->|"Post-commit onDelivery"| Hub
    Sim -->|"Async enqueue"| AI
    Express -->|"Sync Moderation / Q&A"| AI
    AI -->|"REST HTTPS"| Gemini
    AI -->|"Persist Commentary / Audit"| PG
    AI -->|"Post-commit Broadcast"| Hub
```

---

## 4. Frontend Component Architecture

The frontend lives under [apps/web/src/](./apps/web/src/):

- **Routing & Auth:** `app/page.tsx`, `app/login/page.tsx`, `app/signup/page.tsx`, wrapped by [AuthProvider.tsx](./apps/web/src/components/AuthProvider.tsx) (persists JWT session in `localStorage` and handles `401` expiry).
- **Match Centre Orchestrator:** [MatchCentreShell.tsx](./apps/web/src/components/MatchCentreShell.tsx) coordinates:
  - Backend health check via [useBackendHealth.ts](./apps/web/src/hooks/useBackendHealth.ts) (`/api/health`, 10s timeout) and [ConnectionErrorState.tsx](./apps/web/src/components/ConnectionErrorState.tsx).
  - Live WebSocket subscription and sequence tracking via [useMatchSocket.ts](./apps/web/src/hooks/useMatchSocket.ts).
  - Immediate core panels: [Navbar.tsx](./apps/web/src/components/Navbar.tsx), [LiveScoreboardCard.tsx](./apps/web/src/components/LiveScoreboardCard.tsx), [OverPredictionsCard.tsx](./apps/web/src/components/OverPredictionsCard.tsx).
  - Code-split (`next/dynamic`, `ssr: false`) panels: [MatchReplayCard.tsx](./apps/web/src/components/MatchReplayCard.tsx), [LeaderboardCard.tsx](./apps/web/src/components/LeaderboardCard.tsx), [FanChatCard.tsx](./apps/web/src/components/FanChatCard.tsx), [AskMatchCard.tsx](./apps/web/src/components/AskMatchCard.tsx).
- **Pure State & URL Helpers:** [api.ts](./apps/web/src/lib/api.ts) (`normalizeApiBaseUrl`, `resolveApiUrl`, `requestJson` with `AbortController` timeouts), [matchState.ts](./apps/web/src/lib/matchState.ts) (`normalizeAndValidateWebSocketUrl`, `resolveWebSocketUrl`, `applyBallDeliveryToScorecard`, `mergeMissedBallsIntoScorecard`), and [replayState.ts](./apps/web/src/lib/replayState.ts).

---

## 5. Express Backend Architecture

The backend separates Express app wiring from process/socket lifecycle:

- **[app.ts](./apps/server/src/app.ts):** Configures `trust proxy` (`1` hop for Render/reverse proxies), `helmet` (`crossOriginResourcePolicy: 'cross-origin'`), CORS allowlist (`allowedOrigins` from `CLIENT_URL`), `express.json({ limit: '100kb' })`, `/api` routes, 404 handler, and centralized [errorHandler.ts](./apps/server/src/middleware/errorHandler.ts). Importing `app` does not bind a port, enabling Supertest integration tests.
- **[server.ts](./apps/server/src/server.ts):** Creates `http.createServer(app)`, attaches `WebSocketHub` on `/ws`, wires post-commit callbacks from `demoBallSimulator`, `commentary.service`, `prediction.service`, and `chat.service` to `wsHub`, starts `demoBallSimulator` if `SIMULATOR_AUTO_START=true`, starts the AI commentary retry worker, and handles `SIGINT`/`SIGTERM` graceful shutdown (10s force-exit timer).
- **Layered Modules:** `routes/` → `controllers/` → `services/` → `repositories/` → `db/client.ts`.

---

## 6. Authentication and Authorization Flow

- **Passwords:** Hashed with `bcryptjs` (`password.ts`) before persisting to `users`.
- **Tokens:** Signed with `jsonwebtoken` (`jwt.ts`) containing `{ userId, role }` and verified by `authenticate` (`apps/server/src/middleware/auth.ts`).
- **Role Enforcement:**
  - `POST /api/auth/signup` always assigns `role = 'fan'`, ignoring any client-supplied role.
  - `requireFan` permits `'fan'` and `'admin'`; `requireAdmin` restricts endpoints (`POST /api/matches/:id/simulate`, `POST /api/predictions/:matchId/score`) strictly to `'admin'` (`403 FORBIDDEN` for fans, `401 UNAUTHORIZED` when unauthenticated).
  - Admin accounts are provisioned solely via the operator CLI (`apps/server/src/db/createAdmin.ts`).

---

## 7. PostgreSQL Database Architecture

- **Pool & SSL ([client.ts](./apps/server/src/db/client.ts)):** Singleton `pg.Pool` with `DB_POOL_MAX` (default `10`), `connectionTimeoutMillis: 10_000`, and `DATABASE_SSL=auto` (disables SSL for `localhost`/`127.0.0.1`/`::1`, enables `{ rejectUnauthorized: false }` for remote hosts such as Supabase).
- **Transactions:** `withTransaction` wraps `BEGIN`, `COMMIT`, and automatic `ROLLBACK` on error.
- **Error Mapping ([errors.ts](./apps/server/src/db/errors.ts)):** Maps PostgreSQL SQLSTATE codes (`23505` unique violation → `DatabaseConflictError` 409, `23503` foreign key, `23514` check violation) and throws `DatabaseNotConfiguredError` when `DATABASE_URL` is missing.
- **Migrations ([migrate.ts](./apps/server/src/db/migrate.ts)):** Executes `database/migrations/*.sql` in sorted filename order inside transactions, tracked in `schema_migrations`.

---

## 8. Actual Database Schema and Relationships

Schema defined across [001_initial_schema.sql](./database/migrations/001_initial_schema.sql) through [005_match_cycles.sql](./database/migrations/005_match_cycles.sql):

```mermaid
erDiagram
    users ||--o{ predictions : "submits"
    users ||--o{ chat_messages : "posts"
    matches ||--o{ innings : "has"
    matches ||--o{ balls : "records"
    matches ||--o{ predictions : "has"
    matches ||--o{ chat_messages : "hosts"
    matches ||--o{ ai_commentary : "has"
    innings ||--o{ balls : "contains"
    balls ||--o| ai_commentary : "annotated_by"

    users {
        uuid id PK
        text email UK
        text password_hash
        text name
        text role
        timestamptz created_at
        timestamptz updated_at
    }
    matches {
        text id PK
        text title
        text status
        smallint current_innings
        integer current_cycle_id
        timestamptz created_at
        timestamptz updated_at
    }
    players {
        uuid id PK
        text name
        text team
        text role
    }
    innings {
        uuid id PK
        text match_id FK
        integer cycle_id
        smallint innings_number
        text batting_team
        text bowling_team
        integer total_runs
        smallint wickets
        integer legal_balls
    }
    balls {
        uuid id PK
        text match_id FK
        uuid innings_id FK
        integer cycle_id
        integer seq
        smallint over_number
        smallint ball_number
        text striker
        text non_striker
        text bowler
        smallint runs_off_bat
        smallint extras
        text extra_type
        smallint total_runs
        boolean is_legal_delivery
        boolean wicket
        text wicket_type
        text dismissed_player
        text idempotency_key
    }
    predictions {
        uuid id PK
        text match_id FK
        uuid user_id FK
        smallint innings_number
        smallint over_number
        text bucket
        integer points
        text status
        timestamptz scored_at
    }
    chat_messages {
        uuid id PK
        text match_id FK
        uuid user_id FK
        text text
        text moderation_status
        text moderation_category
        text moderation_reason
        timestamptz created_at
    }
    ai_commentary {
        uuid id PK
        text match_id FK
        integer ball_seq FK
        text commentary
        timestamptz created_at
    }
```

### Key Uniqueness Constraints & Indexes

- `innings`: `uq_innings_match_cycle_number UNIQUE (match_id, cycle_id, innings_number)` (replaced `uq_innings_match_number` in `005_match_cycles.sql` so continuous demo cycles preserve historical innings).
- `balls`: `uq_balls_match_seq UNIQUE (match_id, seq)` and partial unique index `uq_balls_match_idempotency_key ON balls (match_id, idempotency_key) WHERE idempotency_key IS NOT NULL`.
- `players`: `uq_players_name_team UNIQUE (name, team)`.
- `predictions`: `uq_predictions_user_over UNIQUE (match_id, user_id, innings_number, over_number)`.
- `ai_commentary`: `uq_ai_commentary_match_seq UNIQUE (match_id, ball_seq)` with composite FK `(match_id, ball_seq) REFERENCES balls (match_id, seq)`.
- `chat_messages`: Partial index `idx_chat_messages_match_approved_created ON chat_messages (match_id, created_at DESC, id DESC) WHERE moderation_status = 'approved'`.

---

## 9. Cricket Scoring and Legal-Ball Calculations

Implemented in [cricketScoring.ts](./apps/server/src/services/cricketScoring.ts):

- **Legal vs. Illegal Deliveries:**
  - Normal, `bye`, and `leg_bye` deliveries set `is_legal_delivery = true` and increment `innings.legal_balls`.
  - `wide` and `no_ball` deliveries set `is_legal_delivery = false` (enforced by DB check constraint `chk_balls_extra_legal`) and **do not** increment `legal_balls`.
- **Overs & Ball Position:**
  - `overNumber = Math.floor(legalBalls / 6) + 1` (1-indexed over), `ballNumber = (legalBalls % 6) + 1` for legal deliveries.
  - Display overs: `Math.floor(legalBalls / 6).${legalBalls % 6}` (e.g., `15.5`).
- **Run Rate:** `totalRuns / (legalBalls / 6)`, returning `0` when `legalBalls === 0`.
- **Innings Completion:** Ends when `wickets >= 10` or `legalBalls >= maxOvers * 6` (default `20` overs), or in innings 2 when the target (`innings1.totalRuns + 1`) is chased.

---

## 10. Ball Persistence and Sequence Generation

Implemented in [deliveryPersistence.service.ts](./apps/server/src/services/deliveryPersistence.service.ts) and [ballSimulator.ts](./apps/server/src/simulator/ballSimulator.ts):

```mermaid
sequenceDiagram
    participant Sim as BallSimulator
    participant Score as cricketScoring
    participant DB as PostgreSQL
    participant Hub as WebSocketHub
    participant AI as Commentary Queue

    Sim->>DB: Hold advisory lock (pg_try_advisory_lock)
    Sim->>Score: validateDelivery(input)
    Sim->>DB: BEGIN
    Sim->>DB: Check idempotency_key (if provided)
    Sim->>DB: SELECT innings ... FOR UPDATE
    Sim->>DB: SELECT MAX(seq) + 1 FROM balls WHERE match_id = $1
    Sim->>DB: INSERT INTO balls (..., cycle_id, seq)
    Sim->>DB: UPDATE innings (total_runs, wickets, legal_balls)
    Sim->>DB: COMMIT
    DB-->>Sim: PersistDeliveryResult (ball + innings)
    Sim->>Hub: broadcastBallDelivery(result)
    Hub-->>Sim: Serialized once per room
    Sim->>AI: enqueueBallCommentary(result) (non-blocking)
```

- **Concurrency & Restart Safety:** `BallSimulator` acquires a PostgreSQL session advisory lock on `demo` so multiple worker instances cannot emit duplicate balls. On startup, it restores `current_cycle_id`, latest `seq`, active innings, striker/non-striker/bowler, and loops cleanly into a new `cycle_id` when a demo match completes without resetting `seq`.

---

## 11. WebSocket Room Management

Implemented in [wsHub.ts](./apps/server/src/websocket/wsHub.ts):

- Attaches to the Express `http.Server` via `WebSocketServer({ noServer: true })` and accepts upgrades **only** on `/ws`.
- Validates browser `Origin` headers against `allowedOrigins` (rejecting disallowed origins during the HTTP upgrade handshake).
- Validates incoming JSON messages with Zod (`wsClientMessageSchema`: `subscribe`, `unsubscribe`, `ping`).
- Maintains `rooms: Map<string, Set<WebSocket>>` and `clients: Map<WebSocket, ClientMeta>` for isolated per-match broadcasting.
- Serializes outbound room payloads once (`JSON.stringify`) before iterating room sockets, skips sockets exceeding `1 MiB` (`bufferedAmount > maxBufferedAmountBytes`), and runs a `30s` ping/pong heartbeat.

---

## 12. Reconnection and Missed-Event Replay

```mermaid
sequenceDiagram
    participant Client as useMatchSocket (Browser)
    participant Hub as WebSocketHub (/ws)
    participant Repo as deliveryReplay / balls.repository

    Client->>Hub: Connect /ws?matchId=demo&since=100
    Hub-->>Client: {"type":"connected","clientId":"..."}
    Note over Hub: Mark socket in replayingRooms[matchId]
    Hub->>Repo: getMatchReplayDeliveries("demo", 100)
    Repo-->>Hub: Balls seq 101..103 (ASC)
    loop While replaying
        Note over Hub: Buffer any live commit for "demo" in replayingRooms
    end
    Hub-->>Client: ball_delivery (seq 101..103)
    Hub-->>Client: Flush buffered live balls with seq > 103 (deduped)
    Hub-->>Client: {"type":"replay_complete","matchId":"demo","lastSeq":103}
    Note over Hub: Move socket to live room
```

- On the frontend, [useMatchSocket.ts](./apps/web/src/hooks/useMatchSocket.ts) tracks `lastSeq` and `seenSeqsRef`, reconnects with exponential backoff (`1s → 2s → 4s → 8s → 16s → 30s` cap + `0–500ms` jitter), pauses while `navigator.onLine === false`, and triggers REST scorecard/chat reconciliation (`onReconcileNeeded`) after reconnect.

---

## 13. Prediction Lifecycle and Scoring

Implemented in [prediction.service.ts](./apps/server/src/services/prediction.service.ts):

```mermaid
flowchart LR
    Open["Over Upcoming (legal_balls < (over-1)*6)"] -->|"POST /api/predictions (Fan)"| Pending["Saved: status='pending', points=0"]
    Open -->|"First ball of over bowled"| Locked["Locked (409 OVER_LOCKED)"]
    Pending -->|"Over completes (6 legal balls)"| Settle["scoreCompletedOver() in TX"]
    Settle -->|"Exact bucket"| Pts10["10 pts, status='scored'"]
    Settle -->|"Adjacent bucket"| Pts3["3 pts, status='scored'"]
    Settle -->|"Other bucket"| Pts0["0 pts, status='scored'"]
    Pts10 & Pts3 & Pts0 -->|"Only if scoredCount > 0"| Broadcast["WS: prediction_over_scored"]
```

- **Idempotency:** `scoreCompletedOver` locks `innings` (`FOR UPDATE`), selects only `status = 'pending'` predictions for `(match_id, innings_number, over_number)`, marks each `status = 'scored'` with `scored_at = NOW()`, and commits. Re-running settlement returns `scoredCount: 0` without double-awarding points.
- **Leaderboard Tie-Breaking:** Ranked by `total_points DESC`, `scored_count DESC`, `name ASC`, `user_id ASC`.

---

## 14. Chat Moderation and Rate Limiting

Implemented in [chat.service.ts](./apps/server/src/services/chat.service.ts), [moderation.service.ts](./apps/server/src/ai/moderation.service.ts), and [rateLimit.ts](./apps/server/src/middleware/rateLimit.ts):

- **Rate Limits:**
  - `POST /api/auth/login`: `30` requests / `15m` per IP
  - `POST /api/auth/signup`: `20` requests / `15m` per IP
  - `POST /api/predictions` & `POST /api/matches/:id/predictions`: `30` requests / `1m` per user
  - `POST /api/chat/:matchId/messages` & `POST /api/matches/:id/chat`: `5` requests / `10s` per user
  - `POST /api/matches/:id/ask`: `15` requests / `1m` per user
- **Fail-Closed Moderation Pipeline:**
  1. Message text wrapped in `<UNTRUSTED_USER_MESSAGE>` delimiters and evaluated by Gemini (with bounded retries/timeout and cooldown tracking).
  2. If Gemini is unavailable or in cooldown and `MODERATION_FALLBACK_URL` + `MODERATION_FALLBACK_API_KEY` are configured, the secondary OpenAI-compatible provider is called.
  3. If all providers fail, the API returns **HTTP `503 MODERATION_UNAVAILABLE`** and persists nothing.
  4. If disallowed, an internal `blocked` audit row is recorded, **HTTP `422 CHAT_MESSAGE_REJECTED`** is returned, and nothing is broadcast or returned by public `GET` endpoints.
  5. If allowed, the message is saved with `moderation_status = 'approved'` and broadcast to the match room via `wsHub.broadcastChatMessage`.

---

## 15. AI Commentary Processing

Implemented in [commentary.service.ts](./apps/server/src/ai/commentary.service.ts):

```mermaid
flowchart LR
    Commit["Ball Committed"] -->|"enqueueBallCommentary (max queue 50)"| Worker["Sequential Queue Worker"]
    Retry["Background Retry Timer (every 15s)"] -->|"Missing rows in last 24h"| Worker
    Worker -->|"Gemini API"| Save["INSERT ... ON CONFLICT (match_id, ball_seq) DO NOTHING"]
    Save -->|"New row saved"| Broadcast["WS: ball_commentary"]
```

- Commentary generation is completely decoupled from delivery persistence and WebSocket ball broadcasts.
- Enforces one commentary row per `(match_id, ball_seq)` via `uq_ai_commentary_match_seq`.
- `startCommentaryRetryWorker()` sweeps persisted balls missing `ai_commentary` entries so transient Gemini `429`/network errors or process restarts are recovered automatically.

---

## 16. Ask the Match Data-Grounding Flow

Implemented in [askMatch.service.ts](./apps/server/src/ai/askMatch.service.ts):

```mermaid
flowchart TD
    Req["POST /api/matches/:id/ask (Fan JWT)"] --> Fetch["Load Scoreboard, Players & Recent Balls from PostgreSQL"]
    Fetch --> Build["Format <GROUNDED_MATCH_DATA> + <UNTRUSTED_FAN_QUESTION>"]
    Build --> Gemini{"Gemini Available?"}
    Gemini -->|"Yes"| Model["Gemini Grounded Answer"]
    Gemini -->|"No / 429 / Timeout"| Fallback["Deterministic PostgreSQL Answerer"]
    Model & Fallback --> Guard{"Question Supported by Match Data?"}
    Guard -->|"Yes"| Resp["200 { answer }"]
    Guard -->|"No (e.g. weather / external stats)"| Refuse["200 { answer: unavailable in current match data }"]
```

---

## 17. API Request Lifecycle

1. Request enters Express (`trust proxy = 1`) → `helmet` security headers → CORS origin validation (`allowedOrigins`).
2. JSON body parsed (`100kb` limit).
3. Route middleware runs `authenticate` / `requireFan` / `requireAdmin` and fixed-window rate limiters (`429` with `Retry-After` & `X-RateLimit-*`).
4. Controller validates params/body with Zod (`400` on validation errors) and delegates to `services/`.
5. Service calls parameterized SQL repositories (`pg`) and maps errors via `AppError` / `mapPostgresError` through `errorHandler.ts` (never leaking stack traces or secrets in production).

---

## 18. Error Handling and Security Boundaries

- **Secrets Isolation:** `DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, and `MODERATION_FALLBACK_API_KEY` are read solely in `apps/server` and never exposed to `apps/web` or logs.
- **SQL Injection Resistance:** All database queries use parameterized `$1, $2, ...` bindings via `pg`.
- **Prompt Injection Defense:** User chat messages and Ask the Match questions are sanitized for XML-like tag delimiters and wrapped in untrusted-input tags with strict JSON schema validation via Zod.
- **CORS & WebSocket Origin Validation:** Both Express CORS and `WebSocketHub` upgrade handling enforce `CLIENT_URL` allowlists.

---

## 19. Environment Configuration

- **Server:** [apps/server/src/config/env.ts](./apps/server/src/config/env.ts) validates all backend variables at startup via Zod. In `NODE_ENV=production`, `JWT_SECRET` (≥ 32 chars) is mandatory. In `NODE_ENV=test`, `.env.test.local`/`.env.test` and `TEST_DATABASE_URL` take precedence.
- **Frontend:** [apps/web/src/lib/api.ts](./apps/web/src/lib/api.ts) and [apps/web/src/lib/matchState.ts](./apps/web/src/lib/matchState.ts) normalize `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL` and reject silent fallback to `.vercel.app` origins for WebSockets.

---

## 20. Deployment Architecture

- **Frontend (`apps/web` on Vercel):** Serves static/App Router UI; requires `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL` configured for Production builds.
- **Backend (`apps/server` on Render):** Persistent Node.js service listening on `0.0.0.0:$PORT`, serving `/api/*` and `/ws`, with `SIMULATOR_AUTO_START=true` and `CLIENT_URL` permitting the Vercel origin.
- **Database (Supabase PostgreSQL):** Runs schema migrations `001`–`005`.

---

## 21. Testing Architecture

- **Backend Unit Tests (`apps/server/tests/*.unit.test.ts`, `health.test.ts`, `wsHub.test.ts`):** Test cricket scoring, Zod validators, rate limiting, WebSocket hub/replay logic, Gemini resilience, and env parsing with mocked DB/AI dependencies.
- **Backend Integration Tests (`apps/server/tests/*.integration.test.ts`):** Run against an isolated local PostgreSQL database (`TEST_DATABASE_URL` validated to require `localhost`, `127.0.0.1`, or `::1`), testing real transactions, advisory locks, `SELECT ... FOR UPDATE`, migrations, seeding, predictions, leaderboard, chat moderation, and WebSocket broadcasts.
- **WebSocket Load Test (`apps/server/tests/ws50Clients.load.test.ts`):** Verifies local multi-client WebSocket room broadcasting.
- **Frontend Unit Tests (`apps/web/tests/*.test.ts(x)`):** Test URL resolution, request timeouts, Match Centre state reconciliation, replay state, predictions/leaderboard UI, fan chat UI, and Ask the Match UI.

---

## 22. Architectural Trade-Offs

- **Single persistent Node.js worker vs. Serverless backend:** Chose a persistent Render service for `apps/server` so WebSocket rooms and the 3s `BallSimulator` timer run reliably without cold-start/stateless timer loss.
- **PostgreSQL advisory locks & `cycle_id` vs. resetting demo tables:** Preserves historical deliveries and `seq` monotonicity across continuous demo cycles while keeping active-cycle scorecards accurate.
- **Fail-closed moderation (`503`) vs. auto-approve:** Prevents unmoderated content from ever appearing in live fan chat during AI provider outages.

---

## 23. Known Limitations

- **No Redis Pub/Sub fan-out:** `WebSocketHub` rooms and fixed-window rate limiters are in-memory to a single `apps/server` process; scaling `apps/server` to multiple instances without adding Redis Pub/Sub would isolate WebSocket rooms per instance.
- **Single-match continuous simulator:** `BallSimulator` targets `demo` by default; multi-match concurrent simulation is not wired into startup.
- **In-memory rate limiting:** Restarting `apps/server` resets rate-limit windows.

---

## 24. Future Improvements

- Wire `REDIS_URL` for Redis Pub/Sub WebSocket room fan-out and distributed rate limiting across multiple backend instances.
- Add AI innings/match summary generation and optional offline PWA caching for scorecards.
- Add automated browser E2E tests (Playwright) against the full Vercel/Next.js + Express + PostgreSQL stack.
