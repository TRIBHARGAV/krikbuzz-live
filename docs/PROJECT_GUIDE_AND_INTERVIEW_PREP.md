# Krikbuzz Live — Complete Engineering Guide & Interview Preparation

> **Scope:** Covers Modules 01–06 (implemented through Stage 6.3) as of commit `ba51d4c`. Future roadmap features (Fan Chat, AI Moderation, Gemini Ball Commentary/Q&A, Redis Pub/Sub, PWA Offline Scorecard, Voice Q&A, Wicket Push Notifications) are explicitly marked as **Planned / Future**.

---

## Part 1: System Architecture & Mermaid Diagrams

```mermaid
flowchart LR
  User["Fan / Admin Browser (Next.js 16 + React 19)"]
  Proxy["Next.js Dev Rewrite (/api/* -> :4000)\nProd Reverse Proxy (/api/* & /ws -> :4000)"]
  Express["Express 5 HTTP API (:4000)"]
  WSHub["WebSocketHub (/ws, ws noServer)"]
  Sim["BallSimulator (demo match, 3s loop)"]
  DB[("Supabase PostgreSQL\n(users, matches, innings, balls, predictions)")]

  User -->|"HTTP /api/*"| Proxy --> Express
  User <-->|"WS /ws (subscribe, lastSeq, live events)"| WSHub
  Express -->|"Parameterized SQL / Transactions"| DB
  Sim -->|"SELECT ... FOR UPDATE + INSERT ball"| DB
  Sim -->|"Post-commit onDelivery"| WSHub
  Express -->|"Post-commit scoreCompletedOver"| WSHub
```

### Sequence Replay & Live Handover Flow

```mermaid
sequenceDiagram
  participant Client as Browser (useMatchSocket)
  participant Hub as WebSocketHub (/ws)
  participant DB as PostgreSQL (balls)

  Client->>Hub: {"type":"subscribe","matchId":"demo","lastSeq":5}
  Hub-->>Client: {"type":"subscribed","matchId":"demo","lastSeq":5}
  Note over Hub: Client placed in replayingRooms buffer
  Hub->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 5 ORDER BY seq ASC
  DB-->>Hub: balls [seq 6, seq 7]
  Hub-->>Client: ball_delivery (seq 6)
  Hub-->>Client: ball_delivery (seq 7)
  Hub-->>Client: {"type":"replay_complete","fromSeq":5,"toSeq":7,"replayedCount":2}
  Note over Hub: Drain buffered live balls with seq > 7, promote to live room
```

---

## Part 2: 20 Core Concepts Explained

### 1. Overall Project Architecture
- **Problem:** Keep frontend UI, backend APIs/WebSockets, and shared TypeScript contracts in sync without code duplication.
- **Why chosen:** npm workspaces monorepo (`apps/web`, `apps/server`, `packages/shared`) with single root `package-lock.json`.
- **Implementation:** `packages/shared/src/index.ts` exports all DTOs, domain types, and WebSocket message unions consumed by both `apps/web` and `apps/server`.
- **On failure:** `npm run typecheck` builds `@krikbuzz/shared` first and catches contract drift across both apps at compile time.

### 2. Frontend / Backend Communication
- **Problem:** Browser requests from `:3000` to `:4000` hit CORS complexity, while WebSocket upgrades cannot use Next.js `rewrites()`.
- **Why chosen:** HTTP `/api/*` uses `apps/web/next.config.ts` rewrites in dev; `/ws` connects directly to `ws://localhost:4000/ws` in dev and `wss://<host>/ws` via a reverse proxy in production.
- **Files:** `apps/web/next.config.ts`, `apps/web/src/lib/api.ts`, `apps/web/src/lib/matchState.ts` (`resolveWebSocketUrl`).

### 3. Next.js & React Responsibilities
- **Problem:** Render fast, mobile-first UI that handles API downtime, WebSocket drops, and authenticated fan flows.
- **Files:** `apps/web/src/app/page.tsx`, `layout.tsx`, `login/page.tsx`, `signup/page.tsx`, `components/MatchCentreShell.tsx`, `LiveScoreboardCard.tsx`, `OverPredictionsCard.tsx`, `LeaderboardCard.tsx`.
- **Note:** React 19 + Next 16 ESLint enforces `react-hooks/set-state-in-effect`, so async effects update state only after `await` or derive booleans from existing state.

### 4. Express Server Architecture
- **Problem:** Separate testable HTTP routing from network socket binding so Supertest can test `app` without port conflicts.
- **Files:** `apps/server/src/app.ts` (`createApp`, `helmet`, explicit `cors`, `express.json({ limit: '100kb' })`, `notFoundHandler`, `errorHandler`) and `apps/server/src/server.ts` (`http.createServer(app)`, `WebSocketHub`, `SIGINT`/`SIGTERM` graceful shutdown).

### 5. Supabase PostgreSQL Integration
- **Problem:** Persist relational cricket, user, and prediction data reliably without exposing credentials.
- **Why chosen:** `pg` connection pool (`apps/server/src/db/client.ts`) with `withTransaction` helper and `mapPostgresError` (`apps/server/src/db/errors.ts`).
- **On failure:** Missing `DATABASE_URL` throws `DatabaseNotConfiguredError` (`503`) rather than silently faking persistence.

### 6. Database Schema & Relationships
- **Files:** `database/migrations/001_initial_schema.sql`, `002_delivery_idempotency.sql`, `003_prediction_scoring_status.sql`.
- **Tables:** `users`, `matches` (`'demo'` stable ID), `players`, `innings` (`UNIQUE(match_id, innings_number)`), `balls` (`UNIQUE(match_id, seq)`, `UNIQUE(match_id, idempotency_key)`), `predictions` (`UNIQUE(match_id, user_id, innings_number, over_number)`, `status`, `scored_at`), plus future tables `chat_messages` and `ai_commentary`.

### 7. Authentication & JWT
- **Problem:** Verify fan/admin identity statelessly without storing session rows in DB.
- **Files:** `apps/server/src/utils/password.ts` (`bcryptjs`), `utils/jwt.ts` (`HS256` `jsonwebtoken`), `middleware/auth.ts` (`authenticate`, `requireFan`, `requireAdmin`), `services/auth.service.ts`.
- **Security rule:** Public signup (`POST /api/auth/signup`) hardcodes `role: 'fan'`; admins are created only via CLI `npm run auth:create-admin`.

### 8. REST APIs
- **Routes (`apps/server/src/routes/index.ts`):**
  - `/api/health` (`GET /` -> `{"status":"ok"}`)
  - `/api/auth` (`POST /signup`, `POST /login`)
  - `/api/matches` (`GET /`, `GET /:id`, `GET /:id/balls?since=`, `GET /:id/scorecard`, `GET /:id/players`)
  - `/api/predictions` (`POST /`, `GET /me`, `GET /:matchId/over/:inningsNumber/:overNumber`, `GET /:matchId/stats`, `GET /:matchId/leaderboard`, `POST /:matchId/score`)

### 9. WebSocket Architecture
- **Files:** `apps/server/src/websocket/wsHub.ts`, `apps/web/src/hooks/useMatchSocket.ts`.
- **Design:** `WebSocketServer({ noServer: true })` attached to `http.Server` on `/ws` only; Zod-validated client messages (`subscribe`, `unsubscribe`, `ping`); `30s` heartbeat `ping`/`pong`; `1 MiB` `bufferedAmount` slow-consumer cap.

### 10. Match Rooms
- **Problem:** Only send match events to clients watching that match.
- **Implementation:** `rooms: Map<string, Set<WebSocket>>` and `replayingRooms: Map<string, Map<WebSocket, WsBallDeliveryMessage[]>>`. JSON payloads are serialized once per room broadcast (`broadcastToMatch`).

### 11. Ball Simulator
- **Files:** `apps/server/src/simulator/ballSimulator.ts`.
- **Behavior:** Generates realistic outcomes (dots, 1/2/3/4/6, wide, no-ball, bye, leg-bye, wicket) every ~3s when started (`SIMULATOR_AUTO_START=true` required), uses PostgreSQL session advisory lock (`pg_try_advisory_lock`) to prevent duplicate workers, and restores striker/non-striker/bowler/seq on restart.

### 12. Transactional Delivery Persistence
- **Files:** `apps/server/src/services/deliveryPersistence.service.ts`, `services/cricketScoring.ts`.
- **Flow:** Opens `withTransaction`, checks `idempotency_key`, locks `innings` row with `SELECT ... FOR UPDATE`, validates & applies delivery via `applyValidatedDelivery`, allocates `MAX(seq) + 1`, inserts `balls` row, updates `innings` aggregates, commits. Only after commit does `onDelivery` trigger WebSocket broadcast.

### 13. Sequence Numbers & Replay
- **Problem:** Mobile networks drop; clients miss balls while offline.
- **Implementation:** Monotonic `seq` per `match_id` (`1, 2, 3...`). Reconnecting clients send `subscribe` with `lastSeq`. `WebSocketHub` buffers live broadcasts during the DB query, sends missed deliveries from `getMatchReplayDeliveries`, emits `replay_complete`, drains buffered events `> toSeq`, and promotes the client to the live room.

### 14. Prediction Submission
- **Files:** `apps/server/src/services/prediction.service.ts` (`submitPrediction`).
- **Rules:** Locks `innings` row (`SELECT ... FOR UPDATE`), rejects completed matches (`409`), rejects if `currentOver > overNumber` or `hasBallInInningsOver` is true (`409 OVER_LOCKED`), inserts row where `uq_predictions_user_over` rejects concurrent duplicates (`409 DUPLICATE_PREDICTION`).

### 15. Prediction Scoring Algorithm
- **Files:** `apps/server/src/services/prediction.service.ts` (`classifyRunsBucket`, `calculatePredictionPoints`, `scoreCompletedOver`).
- **Rules:** Sums `balls.total_runs` for `(innings_id, over_number)`: `0–5`, `6–10`, `11+`. Exact match = `10` pts, adjacent (`0-5`↔`6-10`, `6-10`↔`11+`) = `3` pts, non-adjacent = `0` pts. Updates only `status = 'pending'` rows inside a transaction so scoring can never be awarded twice.

### 16. Leaderboard Ranking
- **Files:** `apps/server/src/repositories/predictions.repository.ts` (`getLeaderboardPage`).
- **SQL:** Single query using `ROW_NUMBER() OVER (ORDER BY total_points DESC, scored_predictions_count DESC, first_prediction_at ASC, user_id ASC)` and `COUNT(*) OVER()` for deterministic pagination without N+1 queries.

### 17. Real-Time Updates
- **Implementation:** `server.ts` wires `setOnOverScoredListener` to `wsHub.broadcastPredictionOverScored(result)`. Emits `prediction_over_scored` strictly after transaction commit and only when `scoredCount > 0`. Frontend `MatchCentreShell` refreshes leaderboard & My Predictions on arrival.

### 18. Error Handling
- **Backend:** Custom `AppError` (`statusCode`, `code`, `message`) formatted uniformly by `errorHandler.ts`; never leaks stack traces or DB secrets.
- **Frontend:** `ApiError` parses `{ error: { code, message } }` in `apps/web/src/lib/api.ts`; `401` triggers `handleUnauthorized()` to clear expired sessions cleanly.

### 19. Testing Architecture
- **Tools:** Vitest + Supertest (`apps/server/tests/*` — 20 files, 86 tests; `apps/web/tests/*` — 2 files, 11 tests). Integration tests run against live Supabase PostgreSQL using isolated timestamped match/user IDs and clean up in `afterAll`.

### 20. Deployment Requirements
- **Topology:** Reverse proxy on single origin routing `/*` -> Next.js (`:3000`), `/api/*` -> Express (`:4000`), and `/ws` (with `Upgrade` headers) -> Express (`:4000`).
- **Worker:** Backend must run on a persistent Node.js container/VM (not serverless) if `SIMULATOR_AUTO_START=true` is enabled.

---

## Part 3: 100 Grounded Interview Questions & Answers

### A. 30 Beginner Questions
1. **What is a monorepo?** A single Git repository hosting multiple packages (`apps/web`, `apps/server`, `packages/shared`) linked via npm workspaces.
2. **Why does `@krikbuzz/shared` exist?** To share TypeScript types (`BallRecord`, `WsServerMessage`, `PredictionRecord`) so frontend and backend never drift.
3. **What does `GET /api/health` return?** Strictly HTTP `200` with `{"status":"ok"}` (`apps/server/src/controllers/health.controller.ts`).
4. **Why separate `app.ts` and `server.ts`?** So Supertest can import `app` without binding port `4000`.
5. **What does `next.config.ts` `rewrites()` do?** Proxies HTTP `/api/*` from `:3000` to `:4000` in development.
6. **Can `next.config.ts` `rewrites()` proxy WebSockets?** No; HTTP `Upgrade: websocket` connects to `:4000/ws` in dev or via a reverse proxy in prod.
7. **How are passwords stored?** Hashed with `bcryptjs` (`apps/server/src/utils/password.ts`); `password_hash` is never returned in API responses.
8. **What is a JWT?** A signed JSON Web Token (`HS256`) containing `sub` (userId) and `role` (`fan` | `admin`).
9. **Where is the JWT sent on API calls?** In the `Authorization: Bearer <token>` header.
10. **What roles exist?** `fan` and `admin`.
11. **Can public signup create an admin?** No; `auth.service.ts` always sets `role: 'fan'`.
12. **What is a legal delivery in cricket?** Normal, bye, and leg-bye deliveries (`is_legal_delivery = true`); wides and no-balls are illegal (`false`).
13. **How are overs formatted?** `Math.floor(legalBalls / 6) + '.' + (legalBalls % 6)` (e.g., `8` legal balls = `1.2`).
14. **How is current run rate (CRR) calculated?** `(totalRuns / legalBalls) * 6` (0 when `legalBalls === 0`).
15. **What are the three prediction buckets?** `'0-5'`, `'6-10'`, and `'11+'`.
16. **How many points for an exact prediction?** `10` points (`3` for adjacent, `0` for non-adjacent).
17. **What happens if a fan predicts twice for the same over?** Rejected with HTTP `409 DUPLICATE_PREDICTION`.
18. **What happens if a fan predicts after the over starts?** Rejected with HTTP `409 OVER_LOCKED`.
19. **What is `demo` in `matches`?** The stable match ID seeded for the always-live demo match.
20. **What does `helmet()` do?** Sets secure HTTP response headers in Express.
21. **What does `zod` validate?** Environment variables (`env.ts`), auth/prediction inputs, and incoming WebSocket JSON frames.
22. **What is `psql` / `pg` Pool?** `pg.Pool` manages reusable PostgreSQL connections in `apps/server/src/db/client.ts`.
23. **What is a database migration?** Versioned SQL file in `database/migrations/` (`001`, `002`, `003`) applied in order.
24. **What is `pino`?** Structured JSON logger used on the backend (`apps/server/src/config/logger.ts`).
25. **Why is `NEXT_PUBLIC_` dangerous for secrets?** Any `NEXT_PUBLIC_*` variable is bundled into browser JavaScript.
26. **What is `ScoreboardSkeleton`?** A loading placeholder rendered while API health or match data loads.
27. **What happens when the backend is offline?** Frontend shows `ConnectionErrorState` with a `Retry connection` button.
28. **What is `vitest`?** The fast unit and integration test runner used in both `apps/server` and `apps/web`.
29. **What is `supertest`?** HTTP assertion library testing Express routes in-process.
30. **What does `concurrently` do in `npm run dev`?** Starts `@krikbuzz/web` (`:3000`) and `@krikbuzz/server` (`:4000`) together.

### B. 30 Intermediate Technical Questions
1. **Why use `WebSocketServer({ noServer: true })`?** It attaches `ws` to Express's existing `http.Server` via the `upgrade` event, sharing port `4000` and rejecting non-`/ws` paths with `404`.
2. **How does `withTransaction` work?** Checks out a `PoolClient`, executes `BEGIN`, runs the callback, `COMMIT`s on success, or `ROLLBACK`s in `catch` and always calls `client.release()`.
3. **Why lock the `innings` row with `SELECT ... FOR UPDATE`?** To serialize concurrent deliveries or prediction-lock checks on the same innings so totals and `seq` never race.
4. **How is duplicate ball delivery prevented?** `balls.idempotency_key` (`UNIQUE (match_id, idempotency_key)` in `002_delivery_idempotency.sql`) returns the existing persisted delivery on retry.
5. **Why are `seq` numbers monotonic per match and never reset?** So `GET /api/matches/:id/balls?since=<seq>` and WebSocket `lastSeq` replay never collide across innings or simulator restarts.
6. **How does `wsHub` validate client messages?** `wsClientMessageSchema` (`z.discriminatedUnion('type', [...])`) parses `subscribe`, `unsubscribe`, and `ping`, returning `INVALID_JSON` or `INVALID_MESSAGE` errors safely.
7. **How does `wsHub` protect against slow mobile consumers?** Checks `ws.bufferedAmount > maxBufferedAmountBytes` (`1 MiB`) in `sendSerialized` and terminates stalled sockets.
8. **Why serialize JSON once in `broadcastToMatch`?** Calling `JSON.stringify(message)` once before looping over `room` avoids redundant CPU work for thousands of subscribers.
9. **How does `useMatchSocket` prevent duplicate ball updates?** Tracks `lastSeqRef` and `seenSeqsRef`, ignoring any `ball_delivery` with `seq <= lastSeqRef.current` or already in `seenSeqsRef`.
10. **How does `useMatchSocket` handle reconnect backoff?** `calculateReconnectDelayMs` doubles delay (`1s -> 2s -> 4s -> 8s -> 16s -> 30s` cap) plus `0–500ms` random jitter to avoid thundering herds.
11. **Why does `useMatchSocket` listen to `window` `offline`/`online`?** To immediately transition to `'offline'`, clear timers, and reconnect + reconcile via REST as soon as connectivity returns.
12. **How does `AuthProvider` detect expired JWTs?** `isJwtExpired` decodes the base64url `exp` claim on mount and every `30s`, and `MatchCentreShell` calls `handleUnauthorized()` on HTTP `401`.
13. **Why does `predictions` have a `status` column (`003_prediction_scoring_status.sql`)?** Because `points = 0` is valid for a scored non-adjacent prediction; `status` (`'pending' | 'scored'`) prevents double-scoring and distinguishes unscored from 0-point predictions.
14. **How does `getLeaderboardPage` avoid N+1 queries?** Uses a single SQL CTE with `ROW_NUMBER() OVER (...)` and `COUNT(*) OVER()` to return ranked entries and total count in one round trip.
15. **What is the deterministic leaderboard tie-breaking rule?** `total_points DESC`, `scored_predictions_count DESC`, `MIN(p.created_at) ASC`, `user_id ASC`.
16. **How does `BallSimulator` avoid running twice in two containers?** Acquires a PostgreSQL session advisory lock (`pg_try_advisory_lock`) keyed by match ID.
17. **What happens if `BallSimulator` fails to persist a delivery?** `this.pendingDelivery` retains the exact `idempotencyKey` for safe retry without skipping or duplicating balls.
18. **How does `BallSimulator` recover striker/non-striker/bowler on restart?** Queries the latest persisted ball and derives the next lineup via `resolveNextLineup`.
19. **Why does `MatchCentreShell` call `reconcileWithRest` on reconnect?** To merge `/scorecard`, `/balls?since=`, `/leaderboard`, and `/predictions/me` so PostgreSQL remains the single source of truth.
20. **How does `errorHandler.ts` handle malformed JSON?** Catches `SyntaxError` with `type === 'entity.parse.failed'` and returns HTTP `400 INVALID_JSON`.
21. **How does `cors` in `app.ts` work?** Checks `req.headers.origin` against `allowedOrigins` (`CLIENT_URL`), returning `403 CORS_ORIGIN_DENIED` for disallowed browser origins.
22. **Why does `requireAdmin` return `403` instead of `401` for fans?** `401` means unauthenticated; `403` means authenticated (`req.user` exists) but lacks `'admin'` role.
23. **How is `matchId` validated in REST endpoints?** `validateMatchIdParam` trims and bounds length (`1..120`), returning `400 VALIDATION_ERROR` on invalid input.
24. **Why is `scoreCompletedOver` safe under concurrent calls?** It locks `innings` (`FOR UPDATE`), locks pending predictions (`FOR UPDATE`), and updates `WHERE status = 'pending'`.
25. **Why does `broadcastPredictionOverScored` check `scoredCount > 0`?** So idempotent repeat calls to `scoreCompletedOver` (`scoredCount: 0`) never emit duplicate WebSocket notifications.
26. **What happens if `wsHub.broadcastPredictionOverScored` throws?** It is caught and logged as a warning; the already-committed PostgreSQL transaction is never rolled back.
27. **Why does `Navbar.tsx` have a `Skip to main content` link in `layout.tsx`?** Keyboard accessibility (WCAG), allowing keyboard users to bypass header links.
28. **Why does `drizzle`/`prisma` not appear in this repo?** Direct parameterized `pg` SQL gives full control over `SELECT ... FOR UPDATE`, advisory locks, and window functions with minimal overhead.
29. **What does `env.ts` enforce in production?** Requires `JWT_SECRET` >= 32 characters and validates all ports/URLs at boot via Zod.
30. **Why is `SIMULATOR_AUTO_START` false by default?** So starting API replicas or test servers never unintentionally mutates `'demo'` match state.

### C. 20 Advanced Project Architecture Questions
1. **Explain the replay-to-live handover race condition and how `WebSocketHub` solves it.** While `replayFetcher` awaits PostgreSQL, new live balls could commit and broadcast. `subscribeClient` puts the socket in `replayingRooms` with a per-client `buffer[]` before launching the async query; `broadcastToMatch` pushes live `ball_delivery` frames into `buffer[]`; after sending replayed balls and `replay_complete`, `performReplayHandover` sorts and drains `buffer[]` skipping `seq <= highestSeq` before moving the socket to `rooms`.
2. **Why can't `WebSocketHub` scale horizontally across 2+ Express pods right now?** `rooms` and `replayingRooms` live in Node.js heap memory. A delivery persisted on Pod A only broadcasts to sockets connected to Pod A. Redis Pub/Sub (planned Module 10+) is needed so all pods receive match events and fan out locally.
3. **What are the bottlenecks at 100,000 concurrent fans?** (a) Single-process WS fan-out & JSON serialization/TCP sockets (file descriptors, event-loop saturation); (b) PostgreSQL connection pool exhaustion if 100k users poll REST or submit predictions simultaneously (needs PgBouncer + Redis read caching); (c) `getLeaderboardPage` computing `SUM/GROUP BY` over large `predictions` tables on every over (needs Redis sorted sets or materialized/cached snapshots).
4. **Why is `localStorage` used for JWTs in Stage 6.3 and what is its trade-off?** Simple SPA integration with `Authorization: Bearer` headers, but vulnerable to XSS token theft compared to `HttpOnly; Secure; SameSite=Lax` cookies.
5. **Why does `server.ts` close `wsHub` before `server.close()` during `SIGTERM`?** HTTP `server.close()` waits for keep-alive and upgraded WebSocket TCP connections to close; closing `wsHub` sends `1001` close frames first so shutdown finishes cleanly before the 10s force-exit timer.
6. **How does `deliveryPersistence.service.ts` guarantee `balls` and `innings` never diverge?** Both the `INSERT INTO balls` and `UPDATE innings` happen inside the same PostgreSQL `withTransaction` under `SELECT ... FOR UPDATE`; any failure rolls back both, and `onDelivery` only runs after `COMMIT`.
7. **Why does `submitPrediction` lock `innings` instead of just relying on `UNIQUE`?** `UNIQUE (match_id, user_id, innings_number, over_number)` prevents duplicate user picks, while `SELECT ... FOR UPDATE` on `innings` prevents a race between a late prediction and a concurrent ball delivery starting that over.
8. **Why is `prediction_over_scored` not replayed via `lastSeq`?** `lastSeq` is tied strictly to `balls.seq`. Leaderboard/prediction state is reconciled via REST (`GET /api/predictions/:matchId/leaderboard` and `/me`) on reconnect, keeping the ball sequence ledger pure.
9. **What happens if `BallSimulator` starts in two pods simultaneously?** Only one acquires `pg_try_advisory_lock`; the second logs and refuses to start a duplicate loop.
10. **Why is `generateRealisticDelivery` decoupled from `persistValidatedDelivery`?** Pure domain generation + `validateDelivery` can be unit-tested deterministically without a database.
11. **How does `useMatchSocket` avoid stale closures in WebSocket event handlers?** Stores `onBallDelivery`, `onMatchStatus`, `onPredictionOverScored`, and `onReconcileNeeded` in refs synced via `useEffect`.
12. **Why did `useMatchSocket` have a subtle bug with `[matchId, initialSeq]`?** Updating `scorecard.latestSeq` changed `initialSeq`, which reset `hasConnectedOnceRef` on every ball; decoupling `initialSeqRef` so state resets only on `[matchId]` fixed it.
13. **Why does `AppError` distinguish operational errors from unexpected errors?** Operational errors (`400`, `401`, `403`, `404`, `409`) return safe client messages; unexpected errors log details server-side and return generic `500 INTERNAL_SERVER_ERROR`.
14. **Why does `wsHub` call `.unref()` on `heartbeatTimer`?** So the background `setInterval` never prevents Node.js from exiting during tests or shutdown.
15. **How does `001_initial_schema.sql` enforce cricket data integrity at the DB level?** Check constraints enforce `total_runs = runs_off_bat + extras`, `(extra_type IN ('wide', 'no_ball') AND is_legal_delivery = FALSE)`, and `wickets <= 10`.
16. **Why does `getLeaderboardPage` use `ROW_NUMBER()` instead of `RANK()`?** So paginated offsets (`limit`/`offset`) never produce ambiguous ties or duplicate ranks across page boundaries.
17. **What happens if `JWT_SECRET` is missing in production?** `env.ts` fails validation or `jwt.ts` throws `503 AUTH_NOT_CONFIGURED`; no fallback secret exists.
18. **Why does `apps/web/vitest.config.mts` coexist with Next.js?** Allows fast unit/SSR testing of React components and hooks without booting a full Next.js server.
19. **How would you add rate limiting without breaking tests?** Mount `express-rate-limit` on `/api/auth` and `POST /api/predictions` with `skip: () => env.NODE_ENV === 'test'` or high test-safe thresholds, and per-socket message throttling in `wsHub`.
20. **How would you migrate `WebSocketHub` to Redis Pub/Sub in Module 10?** Publish `WsServerMessage` to `match:${matchId}` Redis channel after DB commit; each pod subscribes to active local match channels and calls `broadcastToMatch` locally.

### D. 20 Practical Debugging Questions
1. **Why did `eslint` fail with `react-hooks/set-state-in-effect` in `MatchCentreShell.tsx`?** Calling `setState` synchronously inside a `useEffect` body (or helper called directly by `useEffect`) violates React 19's ESLint rule; move `setState` after `await` or derive state.
2. **Why did `next build` fail with `connect EPERM 127.0.0.1` inside a sandbox?** Turbopack spawns child worker processes communicating over loopback TCP; running outside the restricted sandbox or clearing stale `.next` resolves it.
3. **Why did `localhost:3000/api/health` return `500` when the backend was down?** Next.js `rewrites()` proxies `/api/*` to `:4000`, so if Express isn't listening on `4000`, Next returns `ECONNREFUSED` / `500`.
4. **Why did `git status` show `apps/web/next-env.d.ts` modified?** Running `next dev` / `next build` regenerates `next-env.d.ts` types when new routes (`/login`, `/signup`) are added.
5. **Why did `wsHub` tests fail with `EPERM 127.0.0.1` in sandbox?** Opening real TCP sockets on loopback requires host network permission outside the sandbox.
6. **Why did a browser request to `/api/predictions` return `401` after 7 days?** The JWT expired (`TokenExpiredError`); `AuthProvider` clears storage and redirects/prompts sign-in.
7. **Why did `POST /api/predictions` return `409 OVER_LOCKED` on Over 1 even when `overs` was `0.0`?** A wide or no-ball was already bowled (`hasBallInInningsOver` is true), locking Over 1 even though `legal_balls` is still `0`.
8. **Why did `POST /api/predictions/:matchId/score` return `scoredCount: 0`?** All predictions for that over already had `status = 'scored'` (idempotency guard worked).
9. **Why did `POST /api/predictions/:matchId/score` return `409 OVER_NOT_COMPLETED`?** Fewer than 6 legal balls exist in that over and the innings hasn't ended.
10. **Why did `database.unit.test.ts` fail when `LeaderboardEntry` initially changed?** Its mock row only had 4 fields and asserted `.toEqual(...)`; introducing `RankedLeaderboardEntry` preserved backwards compatibility.
11. **Why did `npm run dev` show `net::ERR_ABORTED` on initial `/api/health` in DevTools?** React StrictMode mounts, unmounts (triggering `AbortController.abort()`), and immediately remounts cleanly.
12. **Why did the navbar overflow at `768px`?** Tailwind `md:` activates the full desktop flex navbar at `768px`, which is too narrow for 4 nav items + badges + auth controls.
13. **Why did `Match Centre` wrap onto 2 lines in the navbar when signed in?** Missing `whitespace-nowrap` on the desktop nav link items.
14. **Why did `scorecard` take `~2.3s` on the first request?** Cold connection to remote Supabase PostgreSQL / TLS handshake; subsequent requests are much faster (`~180–390ms`).
15. **Why didn't `demo` match auto-bowl balls on `npm run dev`?** `SIMULATOR_AUTO_START` is `false` by default for safety.
16. **Why did `module05.e2e.integration.test.ts` initially fail on `expect(d1?.ball.isLegalDelivery).toBe(false)`?** The test's mock `random` value `0.72` mapped to a `four` (`0.70–0.81`) instead of a `wide` (`0.87–0.91`).
17. **Why did `ws` reject connections to `ws://localhost:4000/socket`?** `WebSocketHub` enforces `requestPath === '/ws'` and writes `HTTP/1.1 404 Not Found` for any other path.
18. **Why would `useMatchSocket` reconnect repeatedly if `localhost:4000` is down?** Intentional exponential backoff (`1s` up to `30s` + jitter) until the backend returns or browser goes `offline`.
19. **Why does `signup` return `409` if email has uppercase letters or spaces?** `auth.service.ts` normalizes email with `.trim().toLowerCase()` before checking uniqueness.
20. **Why did `git diff --check` fail on `README.md`?** Two trailing spaces used for a Markdown line break triggered Git's whitespace check.

---

## Part 4: Stage B Security Hardening (Rate Limiting & WebSocket Origin Validation)

### Before vs After Architecture

```mermaid
flowchart LR
  subgraph Before["Before Stage B"]
    B1["Client"] -->|"Unlimited POST /auth/* & /predictions"| B2["Express Controllers"]
    B3["Any Origin WS Upgrade"] -->|"Path /ws only"| B4["WebSocketHub"]
  end

  subgraph After["After Stage B"]
    A1["Client"] -->|"POST /auth/* (IP Window) & /predictions (User Window)"| A2["createRateLimiter (429 + Retry-After)"] --> A3["Express Controllers"]
    A4["WS Upgrade /ws"] -->|"Origin Check vs allowedOrigins"| A5{"Allowed or Non-Browser?"}
    A5 -->|"Yes"| A6["WebSocketHub"]
    A5 -->|"No (Disallowed Origin)"| A7["HTTP 403 Forbidden + socket.destroy()"]
  end
```

### 1. How API Rate Limiting Works (`apps/server/src/middleware/rateLimit.ts`)
- **Problem:** Without rate limiting, an attacker can brute-force `POST /api/auth/login`, spam `POST /api/auth/signup`, or flood `POST /api/predictions` to exhaust database connections.
- **Implementation:** `createRateLimiter` tracks `{ count, resetAt }` per key in an in-memory `Map` with an `.unref()`-ed cleanup interval:
  - `authLoginRateLimiter`: `30` requests per `15` minutes per IP (`req.ip`).
  - `authSignupRateLimiter`: `20` requests per `15` minutes per IP.
  - `predictionSubmitRateLimiter`: `30` requests per `1` minute per authenticated `user:${req.user.id}` (so fans on shared campus/mobile NAT Wi-Fi do not block each other).
- **Failure Response:** Returns HTTP `429 RATE_LIMIT_EXCEEDED` with `Retry-After`, `X-RateLimit-Limit`, and `X-RateLimit-Remaining` headers.

### 2. How WebSocket Origin Validation Works (`apps/server/src/websocket/wsHub.ts`)
- **Problem:** CORS (`cors()` in `app.ts`) only protects HTTP `fetch`/XHR requests — it does **not** stop a malicious website (`https://evil.example.com`) from opening `new WebSocket('wss://your-api/ws')` (Cross-Site WebSocket Hijacking).
- **Implementation:** Inside `server.on('upgrade')`, after verifying `requestPath === '/ws'`, `WebSocketHub.isOriginAllowed(req.headers.origin)` checks:
  - If `Origin` is **absent** (non-browser CLI/health tools), it is permitted (matching `cors()` behavior).
  - If `Origin` is **present**, it must match `allowedOrigins` (from `CLIENT_URL`). Otherwise the server writes `HTTP/1.1 403 Forbidden` and destroys the socket before `wss.handleUpgrade`.

### 3. 15 Additional Stage B Security & Responsive UI Interview Questions
1. **Why doesn't Express `cors()` protect WebSockets?** `cors()` only runs on HTTP request/response middleware; WebSocket handshakes use Node's `http.Server` `'upgrade'` event directly.
2. **What is Cross-Site WebSocket Hijacking (CSWSH)?** When a malicious site opens a WebSocket to your backend using the victim's browser/cookies because the server didn't check the `Origin` header.
3. **Why allow missing `Origin` headers on `/ws`?** Non-browser clients (Node `ws`, CLI scripts, load testers) do not send `Origin`; browsers always send `Origin` on cross-site/page-initiated WebSocket connections.
4. **Why return `403 Forbidden` on `socket.write(...)` before `handleUpgrade`?** Once `handleUpgrade` runs, the socket is already upgraded to WebSocket frames; rejecting on the raw TCP socket prevents the handshake completely.
5. **Why key `predictionSubmitRateLimiter` by `user:${req.user.id}` instead of IP?** Hundreds of students on college Wi-Fi share one public IP; keying by verified JWT `userId` prevents one user from blocking everyone else.
6. **Why does `createRateLimiter` run *after* `authenticate` on `POST /api/predictions`?** So `req.user.id` is already verified by JWT before computing the rate-limit key, and unauthenticated requests are rejected early with `401`.
7. **What is the `Retry-After` HTTP header?** Tells clients/browsers how many seconds to wait before retrying after receiving HTTP `429`.
8. **Why call `cleanupTimer.unref()` in `createRateLimiter`?** Ensures the background bucket-pruning timer never keeps the Node.js process alive during `SIGINT`/`SIGTERM` or Vitest exit.
9. **What is the limitation of an in-memory rate limiter?** Each Node.js pod keeps its own `Map`; multi-pod deployments should use a shared Redis counter (`INCR` + `EXPIRE`).
10. **Why did `Navbar.tsx` overflow at `768px`?** Tailwind `md:` (`768px`) enabled the full desktop flex row, which exceeded `768px` width when all nav links + badges + auth buttons were visible.
11. **Why move the desktop navbar breakpoint from `md:` to `lg:` (`1024px`)?** At `768px`–`1023px`, tablets get the clean compact header + slide-down drawer without horizontal clipping.
12. **What does `whitespace-nowrap` fix in flex nav items?** Prevents multi-word labels (`Match Centre`, `Fan Chat`) from wrapping onto two lines when horizontal space tightens.
13. **Why avoid showing `Active` on every navigable link in the mobile drawer?** Multiple `Active` badges confuse screen readers and users; tracking `activeSection` highlights only the current section.
14. **Why check `git diff -- apps/web/next-env.d.ts` before committing?** Next.js dev mode can modify `next-env.d.ts` with local `.next/dev` type paths that shouldn't pollute unrelated commits.
15. **How do you test `429` rate limiting without flaking existing tests?** Keep production/route thresholds reasonable (`20`–`30` requests) and test `createRateLimiter({ maxRequests: 3 })` directly in isolated unit tests.

---

## Part 5: Stage 7.2 — Gemini AI Content Moderation

### 1. What AI Moderation Does & Why It Runs Before Persistence
- Every fan chat message (`POST /api/chat/:matchId/messages`) is evaluated by `moderateChatMessage` (`apps/server/src/ai/moderation.service.ts`) **after** authentication, Zod request validation, and per-user rate limiting, and **before** any public `approved` row is saved.
- Evaluates 7 prohibited categories: `hate_speech`, `harassment`, `threats_violence`, `sexual_content`, `spam`, `personal_info`, and `abusive_language`.

### 2. Prompt-Injection Defense, Structured Output & Fail-Closed Design
- **Untrusted Data Isolation:** The moderation policy lives in Gemini's `systemInstruction`, while user text is wrapped in `<UNTRUSTED_USER_MESSAGE>...</UNTRUSTED_USER_MESSAGE>` with closing tags neutralized (`[TAG]`).
- **Strict Zod Validation (`moderationResultSchema`):** Raw model JSON is parsed and validated for `{ isAllowed, category, reason, confidence }` (`0 <= confidence <= 1`, non-null category when rejected, `null` category when approved).
- **Fail-Closed Guarantee:** Missing `GEMINI_API_KEY`, request timeouts (`GEMINI_MODERATION_TIMEOUT_MS`, default `5000ms`), HTTP `429`/quota errors, malformed JSON, or schema mismatches throw HTTP `503 MODERATION_UNAVAILABLE` — moderation is **never** bypassed.
- **Safe Rejection (`422`):** Disallowed messages are audited internally with `moderation_status = 'blocked'`, `moderation_category`, and `moderation_reason` (never exposed publicly by `findApprovedChatMessagesByMatch`) and return HTTP `422 CHAT_MESSAGE_REJECTED`.
- **Limitations:** LLM classification has external API latency/quota dependencies and can occasionally produce false positives/negatives on nuanced slang; deterministic rate limiting and strict length bounds complement it.

---

## Part 6: Stage 7.3 — Real-Time WebSocket Fan Chat

### WebSocket Chat Lifecycle (Sequence Diagram)

```mermaid
sequenceDiagram
  participant FanA as Fan A Browser
  participant API as Express POST /api/chat/:matchId/messages
  participant Gemini as Gemini Moderation Service
  participant DB as Supabase PostgreSQL (chat_messages)
  participant Hub as WebSocketHub (/ws)
  participant FanB as Fan B Browser (Subscribed to Match)

  FanA->>API: POST /api/chat/demo/messages (Bearer JWT + text)
  API->>Gemini: moderateChatMessage(text)
  alt Rejected or Outage
    Gemini-->>API: isAllowed=false (422) / Error (503)
    API-->>FanA: HTTP 422 or 503 (No WebSocket broadcast)
  else Approved
    Gemini-->>API: isAllowed=true
    API->>DB: INSERT chat_messages (moderation_status='approved')
    DB-->>API: Saved ChatMessageRecord
    API->>Hub: setOnChatMessageListener -> broadcastChatMessage(saved)
    Hub-->>FanA: ws chat_message (matchId room only)
    Hub-->>FanB: ws chat_message (matchId room only)
    API-->>FanA: HTTP 201 { message }
  end
```

### 15 WebSocket Chat, Room Isolation & Scalability Interview Questions
1. **Why broadcast `chat_message` only *after* PostgreSQL persistence?** If the DB write fails, clients would otherwise display phantom messages that vanish on page reload.
2. **What happens if `wsHub.broadcastChatMessage` throws an error?** `chat.service.ts` catches and logs it non-fatally so an already-committed message is never rolled back or lost.
3. **Why strip `moderationStatus`, `moderationCategory`, and `moderationReason` from `WsChatMessage`?** Internal moderation signals are audit-only and should never leak to public fans.
4. **How does `wsHub` prevent Match A fans from seeing Match B chat?** `rooms: Map<string, Set<WebSocket>>` keys subscribers by `matchId`; `broadcastToMatch(record.matchId, ...)` sends only to that room's `Set`.
5. **Why does `broadcastChatMessage` re-check `record.moderationStatus === 'approved'`?** Defense in depth: even if a future caller passes a `pending` or `blocked` record, the hub refuses to emit it.
6. **How are duplicate messages prevented when HTTP history and WebSocket events overlap on reconnect?** `mergeChatMessages` in `matchState.ts` keys messages in a `Map` by `message.id` and sorts chronologically by `(createdAt, id)`.
7. **Why use keyset cursor pagination `(created_at, id) < ($2, $3)` instead of `OFFSET` for chat?** `OFFSET` shifts or duplicates rows as new chat messages arrive in real time; keyset cursors remain stable.
8. **How does `WebSocketHub` handle malformed JSON from a chat client?** `handleRawMessage` catches `JSON.parse` errors and returns `{ type: 'error', code: 'INVALID_JSON' }` without crashing the server.
9. **What happens when a chat client disconnects abruptly?** `ws.on('close')` and `ws.on('error')` call `removeClient(ws)`, removing the socket from every subscribed room `Set`.
10. **Why use HTTP `POST` for sending chat + WebSocket for broadcasting?** HTTP `POST` cleanly integrates Express auth, Zod validation, `429` rate limiting, and `422`/`503` moderation status codes, while WebSocket fans out approved messages to thousands of readers.
11. **What race condition occurs during reconnect between fetching chat history and receiving live `chat_message`?** A message committed during the HTTP `GET /messages` flight can arrive over both REST and WS; `mergeChatMessages` deduplicating by `id` makes the overlap idempotent.
12. **How does `wsHub` prevent slow chat readers from exhausting server memory?** `sendSerialized` checks `ws.bufferedAmount > maxBufferedAmountBytes` (`1 MiB`) and terminates stalled sockets.
13. **Why is `chatSubmitRateLimiter` keyed by `user:${req.user.id}`?** Prevents one noisy fan from flooding Gemini moderation and DB writes without penalizing other fans on the same IP.
14. **How does `useMatchSocket` handle `chat_message` events without stale state?** Stores `onChatMessage` in a ref (`onChatMessageRef`) synced via `useEffect`, avoiding socket reconnects when UI callbacks change.
15. **What is the scaling limit of in-memory `rooms` for WebSocket chat?** Single-instance only; horizontal scaling across multiple pods requires Redis Pub/Sub (`match:<id>:chat`) in Module 10+.

---

## Part 7: Stage 7.4 — Frontend Fan Chat Architecture & Interview Prep

### Frontend Chat Data & Scroll Flow

```mermaid
sequenceDiagram
  participant User as Fan Browser (FanChatCard)
  participant Shell as MatchCentreShell
  participant REST as GET/POST /api/chat/:matchId/messages
  participant WS as useMatchSocket (/ws)

  Shell->>REST: GET /api/chat/demo/messages?limit=30
  REST-->>Shell: { messages, pagination: { nextCursor, hasMore } }
  User->>Shell: Click "Load Older Messages"
  Note over User: Save prevScrollHeight before prepend
  Shell->>REST: GET /api/chat/demo/messages?limit=30&before=nextCursor
  REST-->>Shell: Older approved messages -> mergeChatMessages
  Note over User: useLayoutEffect adjusts scrollTop += newHeight - prevHeight
  User->>Shell: Enter -> postMatchChatMessageApi(text, JWT)
  REST-->>Shell: 201 { message } (or 422/429/503 safe feedback)
  WS-->>Shell: chat_message -> mergeChatMessages (deduplicated by id)
```

### 20 Frontend Chat, WebSocket & AI Moderation Interview Questions
1. **Why must `FanChatCard` never optimistically broadcast unapproved messages?** Unapproved messages have not passed Gemini AI moderation; showing them before `201` could display harmful content and violate fail-closed moderation.
2. **How does `FanChatCard` distinguish the logged-in user's messages from others?** Compares `msg.userId === currentUser.id` to apply emerald styling and a `You` badge, while `msg.userRole === 'admin'` shows an `Admin` badge.
3. **How does `Enter` vs `Shift+Enter` work in the chat `<textarea>`?** `onKeyDown` calls `event.preventDefault()` and triggers `handleAttemptSend()` only when `event.key === 'Enter' && !event.shiftKey`.
4. **How is the 500-character limit enforced on both frontend and backend?** `maxLength={500}` + live `${rawLength}/500` counter + disabled send check on frontend, Zod `.max(500)` in `chat.validator.ts`, and `CHECK (char_length(text) <= 500)` in PostgreSQL.
5. **How does `FanChatCard` preserve scroll position when loading older messages?** Saves `listRef.current.scrollHeight` before calling `onLoadOlder()`, then `useLayoutEffect` adds `el.scrollHeight - prevScrollHeight` to `el.scrollTop` immediately after DOM update.
6. **Why use `useLayoutEffect` instead of `useEffect` for scroll adjustment?** `useLayoutEffect` runs synchronously before browser paint, preventing visible jump/flicker when older messages prepend.
7. **How does auto-scroll avoid interrupting users reading older messages?** `handleScroll` tracks whether `scrollHeight - scrollTop - clientHeight <= 48`; auto-scroll only triggers when near bottom, otherwise showing `"Jump to latest messages"`.
8. **What happens if a message arrives via both `POST` `201` response and `chat_message` WebSocket event?** `mergeChatMessages` deduplicates by `message.id` in a `Map`, so the message renders once.
9. **How does `MatchCentreShell` recover missed chat messages after a WebSocket disconnect?** `reconcileWithRest` fetches `GET /api/chat/:matchId/messages?limit=30` and merges via `mergeChatMessages` alongside scorecard/balls/leaderboard reconciliation.
10. **What does the frontend display on HTTP `422`?** A safe, non-technical message (`"Your message was not posted because it does not meet community guidelines."`) without exposing prompts or raw AI reasoning.
11. **What does the frontend display on HTTP `429`?** `"You are sending messages too fast. Please wait a moment and try again."`
12. **What does the frontend display on HTTP `503`?** `"AI moderation is temporarily unavailable. Please try again later."`
13. **What happens if `POST /api/chat/:matchId/messages` returns HTTP `401`?** `MatchCentreShell` calls `handleUnauthorized()` to clear the expired JWT session and prompt re-login.
14. **Can guest users read Fan Chat?** Yes; `GET /api/chat/:matchId/messages` is public, while the composer is hidden and replaced with Sign in / Sign up CTAs when `currentUser === null`.
15. **Why does `MatchCentreShell` avoid calling `setState` synchronously inside `useEffect`?** React 19 + Next 16 ESLint (`react-hooks/set-state-in-effect`) flags synchronous `setState` in effect bodies; `chatLoading` is derived from `!chatLoaded && !chatError`.
16. **How is XSS prevented when rendering user chat messages?** React JSX escapes `{msg.text}` and `{msg.userName}` automatically (`whitespace-pre-wrap break-words` without `dangerouslySetInnerHTML`).
17. **Why disable the Send button while `isSubmitting` is true?** Prevents accidental double-clicks from triggering duplicate Gemini moderation calls or hitting rate limits.
18. **Why pass `before: chatNextCursor` instead of page numbers for older chat?** Keyset cursor pagination `(created_at, id)` avoids shifting/duplicate messages as new live messages arrive.
19. **What happens if a WebSocket `chat_message` arrives for a different match?** `useMatchSocket` checks `if (msg.matchId === matchId)` before invoking `onChatMessage`.
20. **How does `FanChatCard` stay accessible on mobile and desktop?** Semantic `<section aria-labelledby>`, `<label className="sr-only">` on the textarea, `<time dateTime>`, `role="alert"` on errors, and responsive padding/max-height.
