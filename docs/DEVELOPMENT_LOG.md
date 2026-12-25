# Krikbuzz Live — Development Log

---

## 2026-12-25 — Modules 01–04 Baseline

- **Objective:** Establish monorepo foundation, Supabase PostgreSQL schema/repositories, JWT/RBAC auth, cricket scoring engine, transactional delivery persistence, always-live `demo` simulator, and match read APIs.
- **Verification:** `npm run typecheck`, `npm run lint`, `npm run test` (12 test files / 61 tests), and `npm run build` all passed.
- **GitHub:** Committed on `main` (`a469988`) and pushed to `origin/main`.

---

## 2026-12-25 — Module 05, Stage 5.1: WebSocket Server, Contracts & Match Rooms

- **Objective:** Implement the production-minded WebSocket server hub (`ws` with `noServer: true`), strongly typed client/server contracts in `@krikbuzz/shared`, `/ws` upgrade path enforcement, Zod incoming message validation, match-scoped rooms, heartbeat `ping`/`pong` pruning, `bufferedAmount` slow-consumer protection, and graceful shutdown.
- **Files Created:**
  - `apps/server/src/websocket/wsHub.ts`
  - `apps/server/tests/wsHub.test.ts`
  - `docs/DEVELOPMENT_LOG.md`
- **Files Modified:**
  - `packages/shared/src/index.ts`
  - `apps/server/src/server.ts`
- **Files Removed:**
  - `apps/server/src/websocket/.gitkeep`
  - `docs/.gitkeep`
- **Features Implemented:**
  - Discriminated union WebSocket contracts (`WsClientMessage`, `WsServerMessage`).
  - `WebSocketHub` attached to existing `http.Server` on `/ws` only.
  - Zod validation for `subscribe`, `unsubscribe`, and `ping` messages with safe `INVALID_JSON` / `INVALID_MESSAGE` error responses.
  - Match-scoped room subscriptions (`Map<string, Set<WebSocket>>`), disconnect cleanup, heartbeat `ping`/`pong` pruning, `bufferedAmount` slow-consumer termination, and graceful `SIGINT`/`SIGTERM` shutdown.
- **Tests Executed & Results:**
  - Added `apps/server/tests/wsHub.test.ts` (9 test blocks covering all 11 Stage 5.1 requirements).
  - Full suite (`npm run test`): **13/13 test files passed, 70/70 tests passed**.
  - `npm run typecheck`, `npm run lint`, and `npm run build`: **PASS** (exit `0`).
- **Remaining Work & Next Stage:**
  - **Stage 5.2:** Completed below.
  - **Stage 5.3:** Frontend WebSocket client hook and live Match Centre scoreboard UI.

---

## 2026-12-25 — Module 05, Stage 5.2: Post-Commit Delivery Broadcasting & Sequence Replay

- **Objective:** Connect `BallSimulator` post-commit `onDelivery` callback to `WebSocketHub` and implement gap-free, duplicate-free `lastSeq` replay with buffered live handover.
- **Files Created:**
  - `apps/server/src/services/deliveryReplay.service.ts`
  - `apps/server/tests/wsBroadcastReplay.unit.test.ts`
  - `apps/server/tests/wsBroadcastReplay.integration.test.ts`
- **Files Modified:**
  - `apps/server/src/websocket/wsHub.ts`
  - `apps/server/src/simulator/ballSimulator.ts`
  - `apps/server/src/server.ts`
  - `README.md`
  - `ARCHITECTURE.md`
  - `docs/DEVELOPMENT_LOG.md`
- **Features Implemented:**
  - `BallSimulator.setOnDelivery` wired in `server.ts` to `wsHub.broadcastBallDelivery(result)`, firing strictly after PostgreSQL transaction commit (never on rollback).
  - Single JSON serialization per match room broadcast.
  - `getMatchReplayDeliveries(matchId, afterSeq)` retrieving missed deliveries via `findBallsAfterSeq` and reconstructing exact `InningsScoringState` snapshots.
  - Per-client `replayingRooms` buffer ensuring zero gaps, zero duplicates, and strict ascending `seq` order across the `replay_complete` -> live handover.
- **Tests Executed & Results:**
  - Added `wsBroadcastReplay.unit.test.ts` (4 tests) and `wsBroadcastReplay.integration.test.ts` (1 live Supabase test).
  - Full suite (`npm run test`): **15/15 test files passed, 75/75 tests passed**.
  - `npm run typecheck`, `npm run lint`, and `npm run build`: **PASS** (exit `0`).
- **Remaining Work & Next Stage:**
  - **Stage 5.3:** Frontend WebSocket client hook and live Match Centre scoreboard UI.
