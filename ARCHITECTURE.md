# Krikbuzz Live — System Architecture

> **Status Note:** This document clearly separates **Implemented (Modules 01 & 02)** components from **Proposed Architecture (Modules 03+)**. Live Supabase migration execution requires `DATABASE_URL` in `.env`, and no load-test traffic benchmarks are claimed at this stage.

---

## 1. System Overview

Krikbuzz Live is a mobile-first real-time cricket match centre built as a TypeScript monorepo (`@krikbuzz/web`, `@krikbuzz/server`, `@krikbuzz/shared`).

- **Implemented (Modules 01 & 02):**
  - Clean separation between the Next.js App Router frontend (`:3000`) and the Express 5 API server (`:4000`).
  - Shared compile-time domain and API contracts in `packages/shared`.
  - Development HTTP rewrite proxying `/api/*` from `:3000` to `:4000`.
  - Express wrapped in Node's `http.createServer(app)` with graceful `SIGINT`/`SIGTERM` shutdown (draining both HTTP connections and the PostgreSQL pool) and an attachment point for `ws` WebSocket upgrades.
  - Supabase PostgreSQL database layer (`apps/server/src/db/`), versioned SQL migration (`database/migrations/001_initial_schema.sql`), idempotent demo seed (`database/seed.sql`), and parameterized domain repositories (`apps/server/src/repositories/`).
- **Proposed (Future Modules):**
  - JWT authentication, continuous single-leader ball-by-ball simulator, Redis Pub/Sub event distribution, WebSocket broadcast gateway with sequence-based replay, and asynchronous Gemini AI workers.

---

## 2. Architecture Diagram (Current & Target State)

```mermaid
flowchart TD
    Client["Mobile & Desktop Clients (Browser / PWA)"]
    Proxy["Reverse Proxy (Nginx / Caddy / ALB - Single Public Origin)"]

    subgraph Frontend["Frontend Tier (Implemented Shell: Module 01)"]
        Next["Next.js App Router (:3000)"]
    end

    subgraph Backend["Backend Tier (:4000)"]
        Express["Express 5 REST API (Implemented: /api/health)"]
        Repos["PostgreSQL Repositories & DB Pool (Implemented: Module 02)"]
        WS["ws WebSocket Gateway (Proposed: /ws)"]
        Sim["Single Active Match Simulator (Proposed)"]
        AI["Async AI Workers - Gemini API (Proposed)"]
    end

    subgraph Data["State & Scaling Tier"]
        Redis["Redis Pub/Sub + Replay Stream (Proposed)"]
        PG["Supabase PostgreSQL (Schema & Repos Implemented: Module 02)"]
    end

    Client -->|"HTTPS + WSS"| Proxy
    Proxy -->|"/*"| Next
    Proxy -->|"/api/*"| Express
    Proxy -->|"/ws (HTTP Upgrade)"| WS

    Express --> Repos
    Repos --> PG
    Sim -->|"Persist balls + seq"| Repos
    Sim -->|"Publish ball + seq"| Redis
    Redis -->|"Fan-out to API instances"| WS
    WS -->|"Broadcast / Replay"| Client
    Redis -->|"Non-blocking queue"| AI
    AI -->|"Commentary / Moderation / Q&A"| Repos
```

---

## 3. Component Responsibilities

### Frontend Responsibilities (`apps/web`)
- **Implemented (Modules 01, 05 Stage 5.3, 06 Stage 6.3 & 07 Stage 7.4):**
  - Render a mobile-first, accessible Match Centre shell with a lightweight light-mode palette and emerald pitch accents, plus `/login` and `/signup` JWT session flows (`AuthProvider`), over predictions + My Predictions (`#predictions`), paginated match leaderboard (`#leaderboard`), and live moderated Fan Chat (`#fan-chat`).
  - Dynamically verify backend health via `/api/health` and load persisted match, prediction, leaderboard, and cursor-paginated chat data via `/api/matches/*`, `/api/predictions/*`, and `/api/chat/*`.
  - Maintain a single `useMatchSocket` WebSocket connection per active match with `lastSeq` recovery, `prediction_over_scored` and `chat_message` live handling, exponential backoff + random jitter, browser `offline`/`online` handling, duplicate-sequence/ID filtering, and REST reconciliation on reconnect.
  - Explicitly distinguish API connectivity, WebSocket stream status, and match status so users never see fabricated scores.
- **Proposed (Future Modules):**
  - Maintain a single resilient WebSocket connection per active tab with exponential backoff and `lastSeq` tracking.
  - Render ball-by-ball scoreboard updates, over predictions, leaderboard standings, moderated fan chat, AI summaries, voice Q&A input, and offline PWA cached scorecards.

### Backend Responsibilities (`apps/server`)
- **Implemented (Modules 01 & 02):**
  - Validate environment variables at boot with Zod `4.6.7` (`NODE_ENV`, `PORT`, `CLIENT_URL`, `DATABASE_URL`, `DATABASE_SSL`, `DB_POOL_MAX`, and optional future keys).
  - Enforce HTTP security headers (`helmet`), explicit CORS origin checks, conservative JSON body limits (`100kb`), centralized error handling without secret/stack leaks, and Pino structured logging.
  - Manage Supabase PostgreSQL pooling, transactions, explicit missing-configuration errors (`DatabaseNotConfiguredError`), SQLSTATE constraint mapping (`mapPostgresError`), migrations, idempotent demo seeding, and parameterized repositories.
  - Bind Express to an explicit Node `http.Server` and handle `SIGINT`/`SIGTERM` cleanly.
- **Proposed (Future Modules):**
  - Role-based JWT authentication (`fan` and `admin`), match administration endpoints, ball-by-ball simulation, WebSocket room management, prediction scoring, chat moderation, and AI enrichment.

---

## 4. Database Architecture & Entity Relationships (Implemented: Module 02)

Schema defined in `database/migrations/001_initial_schema.sql` with parameterized repositories in `apps/server/src/repositories/`.

### Entity Relationship Diagram

```mermaid
erDiagram
    users ||--o{ predictions : "submits"
    users ||--o{ chat_messages : "posts"
    matches ||--|{ innings : "has"
    matches ||--o{ balls : "records"
    matches ||--o{ predictions : "receives"
    matches ||--o{ chat_messages : "hosts"
    matches ||--o{ ai_commentary : "enriches"
    innings ||--o{ balls : "contains"
    balls ||--o| ai_commentary : "referenced_by_(match_id,ball_seq)"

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
        timestamptz created_at
        timestamptz updated_at
    }

    players {
        uuid id PK
        text name
        text team
        text role
        timestamptz created_at
    }

    innings {
        uuid id PK
        text match_id FK
        smallint innings_number
        text batting_team
        text bowling_team
        integer total_runs
        smallint wickets
        integer legal_balls
        timestamptz created_at
    }

    balls {
        uuid id PK
        text match_id FK
        uuid innings_id FK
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
        text commentary
        timestamptz created_at
    }

    predictions {
        uuid id PK
        text match_id FK
        uuid user_id FK
        smallint innings_number
        smallint over_number
        text bucket
        integer points
        timestamptz created_at
    }

    chat_messages {
        uuid id PK
        text match_id FK
        uuid user_id FK
        text text
        text moderation_status
        timestamptz created_at
    }

    ai_commentary {
        uuid id PK
        text match_id FK
        integer ball_seq
        text commentary
        timestamptz created_at
    }
```

### Key Integrity Rules, Constraints, and Indexes

- **Monotonic Ball Sequence (`balls`):**
  - `CONSTRAINT uq_balls_match_seq UNIQUE (match_id, seq)` guarantees each sequence number appears at most once per match.
  - Indexes `idx_balls_match_id`, `idx_balls_innings_id`, `idx_balls_seq`, and `idx_balls_match_seq` optimize missed-ball replay (`WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`) and scorecard assembly.
- **Extras vs. Legal Balls (`balls` & `innings`):**
  - `chk_balls_extra_legal` enforces at the database layer that `wide` and `no_ball` deliveries always carry `is_legal_delivery = FALSE`.
  - `saveBall` wraps the `INSERT INTO balls` and `UPDATE innings` inside a single PostgreSQL transaction, incrementing `innings.legal_balls` only when `is_legal_delivery = TRUE`.
- **Single Prediction Per User Per Over & Idempotent Scoring (`predictions`):**
  - `CONSTRAINT uq_predictions_user_over UNIQUE (match_id, user_id, innings_number, over_number)` prevents duplicate over predictions even under concurrent client retries.
  - `003_prediction_scoring_status.sql` adds `status` (`'pending' | 'scored'`) and `scored_at`; `submitPrediction` locks the `innings` row with `SELECT ... FOR UPDATE` to enforce over-start locking, and `scoreCompletedOver` computes `10` (exact) / `3` (adjacent) / `0` (non-adjacent) points strictly from persisted `balls` while updating only `status = 'pending'` rows so points are never awarded twice.
  - **Moderated Fan Chat (`chat_messages`, Module 07 Stages 7.1–7.3):** `004_chat_moderation_indexes.sql` adds `moderation_category`, `moderation_reason`, and a partial cursor index on `(match_id, created_at DESC, id DESC) WHERE moderation_status = 'approved'`. `postMatchChatMessage` runs fail-closed Gemini AI moderation (`503` on outage/timeout, `422` on rejection) before saving `'approved'` rows and broadcasting `chat_message` to the match room via `setOnChatMessageListener`.
  - `GET /api/predictions/:matchId/leaderboard` ranks users in a single SQL query (`ROW_NUMBER()` + `COUNT(*) OVER()`) ordered by `total_points DESC, scored_predictions_count DESC, MIN(created_at) ASC, user_id ASC`, and `setOnOverScoredListener` broadcasts `prediction_over_scored` on `/ws` only after commit when `scoredCount > 0` (single-instance delivery; multi-pod fan-out requires Redis Pub/Sub in a later module).
  - Indexes on `(match_id, innings_number, over_number)` and `(match_id, user_id)` support fast over settlement and leaderboard aggregation (`SUM(points)`).
- **Single AI Commentary Per Ball (`ai_commentary`):**
  - `CONSTRAINT uq_ai_commentary_match_seq UNIQUE (match_id, ball_seq)` plus composite `FOREIGN KEY (match_id, ball_seq) REFERENCES balls (match_id, seq)` prevents duplicate or orphaned AI commentary rows.
- **How Sequence Numbers Stay Unique Across Simulator Loops:**
  - The `'demo'` match uses a stable text ID (`'demo'`). When the simulator finishes a simulated match cycle and loops, it **never resets `balls.seq` to `1`**; it calls `getLatestBallSeq('demo')` (`COALESCE(MAX(seq), 0)`) and resumes from `maxSeq + 1`. Historical rows remain intact, `seq > lastSeq` replay cursors stay valid for connected clients, and `(match_id, seq)` uniqueness is never violated.

---

## 5. WebSocket Architecture (Implemented: Module 05)

*Status: Implemented in `apps/server/src/websocket/wsHub.ts` and wired to `demoBallSimulator` in `apps/server/src/server.ts`, with end-to-end verification in `apps/server/tests/module05.e2e.integration.test.ts`.*

- **Single-Origin Upgrade Routing:** `WebSocketHub` uses `WebSocketServer({ noServer: true })` hooked to `server.on('upgrade', ...)` on `/ws` only (rejecting other paths with `404`). In production, a reverse proxy routes `/ws` HTTP `Upgrade: websocket` requests directly to Express's underlying `http.Server`. Next.js `rewrites()` are strictly for HTTP `/api/*` in development and cannot upgrade WebSockets.
- **Connection Lifecycle & Safety:**
  - Incoming messages (`subscribe`, `unsubscribe`, `ping`) are validated with Zod; malformed payloads receive structured `error` frames.
  - Heartbeat `ping`/`pong` checks prune unresponsive mobile sockets (`runHeartbeatCheck`) to prevent file descriptor exhaustion.
  - Slow-consumer backpressure checks (`ws.bufferedAmount > maxBufferedAmountBytes`) terminate stalled sockets before memory balloons.
  - `broadcastBallDelivery` fires **only after** `persistValidatedDelivery` commits to PostgreSQL, serializing each JSON payload once per room.

---

## 6. Sequence-Based Replay Strategy (Implemented: Stage 5.2)

Mobile clients frequently switch between Wi-Fi and cellular networks during live matches.

1. Every simulated delivery receives a strictly monotonic `seq` integer per match (`1, 2, 3, ...`), persisted in `balls` with `UNIQUE (match_id, seq)`.
2. On reconnect, the client sends `{ type: 'subscribe', matchId, lastSeq }`.
3. `WebSocketHub` places the client into a per-match `replayingRooms` buffer while `getMatchReplayDeliveries(matchId, lastSeq)` queries `findBallsAfterSeq` from Supabase PostgreSQL and reconstructs exact `InningsScoringState` snapshots.
4. Any live `ball_delivery` broadcasts occurring during the DB query are buffered per client; after sending replayed balls in ascending `seq` order and emitting `replay_complete`, the hub drains buffered events with `seq > toSeq` (preventing duplicates and gaps) and promotes the client into the live room.

---

## 7. Redis Pub/Sub Scaling Strategy (Proposed)

1. All WebSocket gateway instances subscribe to match-scoped Redis channels (e.g., `match:<id>:balls`, `match:<id>:chat`, `match:<id>:ai`).
2. When the simulator emits a ball event, it persists to PostgreSQL and publishes a single JSON message to Redis Pub/Sub.
3. Every Node.js worker receives the event once and fans it out to its locally connected WebSocket sockets.
4. For chat and predictions, API instances publish mutations to Redis so fans connected to different backend pods stay synchronized.

---

## 8. Background AI Processing Strategy (Implemented: Module 08)

Gemini API calls (commentary generation, chat moderation, grounded Q&A) have external latency and rate limits. Therefore:

- **Never block the ball-delivery hot path:** `demoBallSimulator.setOnDelivery` in `server.ts` broadcasts `ball_delivery` immediately via WebSocket and invokes `generateAndPersistBallCommentary` (`apps/server/src/ai/commentary.service.ts`) asynchronously.
- **Idempotent Enrichment:** Commentary is persisted at most once per `(match_id, ball_seq)` via `saveAiCommentaryIdempotent` (`ON CONFLICT (match_id, ball_seq) DO NOTHING`) and broadcast via `ball_commentary` on `/ws`.
- **Grounded Q&A (`POST /api/matches/:id/ask`):** `askTheMatch` (`apps/server/src/ai/askMatch.service.ts`) fetches live PostgreSQL scoreboard, player stats, and recent balls, isolates `<UNTRUSTED_FAN_QUESTION>` from `<GROUNDED_MATCH_DATA>`, refuses unsupported facts, and fails closed (`503 AI_SERVICE_UNAVAILABLE`) when Gemini is unavailable.
- **Chat Moderation (`apps/server/src/ai/moderation.service.ts`):** Synchronous pre-persistence 7-category moderation (`5` messages / `10s` per user), returning HTTP `422` on rejection and `503` on outage.

---

## 9. Single Active Simulator Strategy (Module 09)

Running multiple simulator loops across horizontally scaled pods would produce conflicting balls and duplicate `seq` numbers.

- **Leader Election / Distributed Lease:** `BallSimulator` acquires both an in-process guard (`activeInProcessMatches`) and a PostgreSQL session advisory lock (`pg_try_advisory_lock(hashtext('krikbuzz_simulator:' || matchId))`) on a dedicated `PoolClient` so only one worker can simulate `'demo'` at a time. Lock contention logs `'Simulator lock contention'` and rejects with `409 SIMULATOR_ALREADY_RUNNING`.
- **Sequence Continuity & Continuous Demo Lifecycle:** On startup, `BallSimulator` recovers `lastSeq = MAX(seq)` from `balls`, restores the active innings and striker/non-striker/bowler lineup, and logs `'Simulator recovery'`. When `'demo'` completes both innings (`loopOnComplete: true`), `resetMatchCycleForLoop` transactionally resets `innings` counters (`total_runs = 0, wickets = 0, legal_balls = 0`) and `matches` (`status = 'live', current_innings = 1`) **without resetting `balls.seq`**, preserving monotonic WebSocket replay.
- **Observability:** `GET /api/health` remains `{ "status": "ok" }`, while `GET /api/health/simulator` reports non-sensitive runtime status (`running`, `lockHeld`, `currentInningsNumber`, `lastSeq`, `lastError`, `deliveriesProcessed`).
- **Persistent Worker Requirement:** Serverless runtimes (e.g., Vercel Functions / AWS Lambda) terminate after each request and cannot sustain a continuous 3-second simulator loop. Production requires a persistent Node.js container/VM with `SIMULATOR_AUTO_START=true` and `SIGINT`/`SIGTERM` graceful shutdown (awaiting any in-flight step and releasing the advisory lock).

---

## 10. Horizontal Scaling Approach (Proposed)

- **Stateless API & WebSocket Pods:** Multiple Express + `ws` instances sit behind a Layer-7 load balancer supporting WebSockets (least-connections routing).
- **Sticky Sessions Not Required for State:** Because match state lives in PostgreSQL and Redis (not pod memory), clients can reconnect to any healthy pod and recover missed events via `lastSeq`.
- **Read-Heavy Offloading:** Leaderboard snapshots and match metadata are cached in Redis with short TTLs so `100,000` fans don't hammer PostgreSQL on reconnect storms.

---

## 11. Potential Bottlenecks at 100,000 Concurrent Fans

*Architectural analysis of failure modes that must be addressed before high-scale deployment:*

1. **Event Loop Saturation During Broadcasts:** Serializing `JSON.stringify` 100,000 times per ball inside Node.js wastes CPU. *Mitigation:* Serialize each payload **once** per pod before iterating sockets, or offload fan-out across clustered workers.
2. **Thundering Herd on Reconnects:** After a brief network drop or wicket spike, tens of thousands of clients reconnecting simultaneously can overwhelm TLS termination, JWT verification, and DB lookups. *Mitigation:* Jittered exponential backoff on clients, Redis-cached replay windows, and connection rate-limiting at the edge.
3. **Slow-Consumer Memory Bloat:** Mobile clients on poor 3G connections accumulate unread WebSocket buffers in Node.js heap. *Mitigation:* Monitor `socket.bufferedAmount` and disconnect/resync slow sockets cleanly.
4. **Database Connection Exhaustion:** Direct PostgreSQL queries per prediction or Q&A request exhaust connection pools. *Mitigation:* PgBouncer / Supabase transaction pooling, batched prediction scoring at over boundaries, and Redis read caching.
5. **Chat & AI Cost Explosion:** Unbounded fan chat floods all sockets and burns Gemini quota. *Mitigation:* Per-user token-bucket rate limits, batch/rule-based pre-filtering before AI moderation, and channel sharding or slow-mode during wickets.

---

## 12. Engineering Trade-Offs

| Decision | Chosen Approach | Alternative Considered | Rationale |
| --- | --- | --- | --- |
| Monorepo Tooling | `npm` workspaces + single root lockfile | Turborepo / pnpm / separate repos | Zero extra build daemon overhead; native Node/npm tooling easy to explain and maintain solo |
| Database Driver | `pg` (`node-postgres`) Pool via `DATABASE_URL` | PostgREST-only `@supabase/supabase-js` | Supports SQL migrations, explicit `BEGIN`/`COMMIT` transactions for atomic ball+innings writes, and `GROUP BY` leaderboard queries against Supabase PostgreSQL |
| WebSocket Library | Native `ws` on Node `http.Server` | Socket.IO | Lower protocol overhead, transparent HTTP `Upgrade` lifecycle, exact control over `seq` replay and backpressure |
| API Proxy in Dev | Next.js `rewrites()` for `/api/*` | Direct cross-origin `localhost:4000` calls from browser | Avoids CORS preflight noise in dev and mirrors single-origin production routing while keeping reverse proxy requirements explicit for `/ws` |
| Env Validation | Zod 4 schema in `server/src/config/env.ts` | Requiring all credentials at health-check boot | Validates URL formats immediately while allowing `/api/health` and unit tests to run before Supabase credentials are added |

---

## 13. Production Deployment Topology (Module 10)

```
┌───────────────────────────┐
│   Browser / Mobile PWA    │
└──────┬───────────────┬────┘
       │ HTTPS         │ HTTPS REST + WSS (/ws)
       ▼               ▼
┌──────────────┐  ┌────────────────────────────────────────────┐
│ Vercel       │  │ Persistent Node.js Backend (@krikbuzz/server)│
│ (@krikbuzz/  │  │ - Express HTTP API + Helmet + CORS + RateLimit│
│  web)        │  │ - trust proxy = 1 (X-Forwarded-For client IP) │
│              │  │ - Native ws hub attached to http.Server (/ws) │
│ NEXT_PUBLIC_ │  │ - Always-live BallSimulator (SIMULATOR_AUTO_START)│
│  API_URL     │  └──────────────┬───────────────┬─────────────┘
│  WS_URL      │                 │               │
└──────────────┘                 │ PostgreSQL    │ HTTPS (server-only)
                                 │ SSL + Pool    ▼
                                 ▼         ┌───────────────────┐
                       ┌─────────────────┐ │ Google Gemini API │
                       │ Supabase        │ │ (GEMINI_API_KEY)  │
                       │ PostgreSQL      │ └───────────────────┘
                       └─────────────────┘
```

- **Frontend (Vercel):** Serves the Next.js App Router UI. Uses `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL` (or `API_PROXY_TARGET` for HTTP rewrites) without any backend secrets in client bundles.
- **Backend (Persistent Node.js Host):** Runs `node dist/server.js` on a single `http.Server` shared by Express (`/api/*`) and `WebSocketHub` (`/ws`), with `trust proxy = 1`, explicit `CLIENT_URL` CORS + WebSocket `Origin` allowlist, and `SIGINT`/`SIGTERM` graceful shutdown.

---

## 14. Future Load Testing Strategy (Proposed)

*Note: No load tests have been executed yet (`tests/load/` is reserved for future modules).*

Once the WebSocket gateway and simulator are implemented:
- Use **k6** or **Artillery** scripts in `tests/load/` to simulate staged concurrency (`1k -> 10k -> 50k` WebSocket connections) from distributed runners.
- Measure:
  - p95 / p99 ball-to-client broadcast latency.
  - Missed-event replay accuracy during forced socket drops.
  - Node.js heap usage, GC pause times, and event-loop lag (`monitorEventLoopDelay`).
  - Redis Pub/Sub throughput and PostgreSQL connection pool saturation.
