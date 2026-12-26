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
  - **Stage 5.3:** Completed below.
  - **Stage 5.4:** Module 05 end-to-end verification and hardening.

---

## 2026-12-25 — Module 05, Stage 5.3: Frontend Live Match Centre & WebSocket Integration

- **Objective:** Implement the frontend WebSocket client (`useMatchSocket`), REST scorecard/balls/players integration, duplicate-sequence prevention, reconnect reconciliation, and mobile-first Live Match Centre UI.
- **Files Created:**
  - `apps/web/src/lib/matchState.ts`
  - `apps/web/src/hooks/useMatchSocket.ts`
  - `apps/web/src/components/WsStatusBadge.tsx`
  - `apps/web/src/components/LiveScoreboardCard.tsx`
  - `apps/web/vitest.config.mts`
  - `apps/web/tests/matchCentre.unit.test.tsx`
- **Files Modified:**
  - `apps/web/src/lib/api.ts`
  - `apps/web/src/components/MatchCentreShell.tsx`
  - `apps/web/package.json`
  - `package.json`
  - `README.md`
  - `ARCHITECTURE.md`
  - `docs/DEVELOPMENT_LOG.md`
- **Features Implemented:**
  - `useMatchSocket` connecting to `/ws`, subscribing with `lastSeq`, handling `connected`/`subscribed`/`ball_delivery`/`replay_complete`/`match_status`/`pong`/`error`, reconnecting with capped exponential backoff + jitter, and responding to browser `offline`/`online` events.
  - Pure state reconcilers (`applyBallDeliveryToScorecard`, `applyMatchStatusToScorecard`, `mergeMissedBallsIntoScorecard`) enforcing sequence deduplication and REST reconciliation.
  - `LiveScoreboardCard` & `WsStatusBadge` displaying batting/bowling teams, runs/wickets, legal-ball overs, CRR, recent ball-by-ball feed, and persisted player stats.
- **Tests Executed & Results:**
  - Added `apps/web/tests/matchCentre.unit.test.tsx` (5 tests).
  - Full workspace suite (`npm run test`): **16/16 test files passed, 80/80 tests passed** (`75` server + `5` web).
  - `npm run typecheck`, `npm run lint`, and `npm run build`: **PASS** (exit `0`).
- **Remaining Work & Next Stage:**
  - **Stage 5.4:** Completed below.
  - **Module 06:** Over-by-over predictions and live leaderboard.

---

## 2026-12-25 — Module 05, Stage 5.4: End-to-End Verification & Hardening

- **Objective:** Verify the full real-time pipeline end-to-end (`BallSimulator` -> delivery validation -> PostgreSQL commit -> `WebSocketHub` broadcast -> match room isolation -> `lastSeq` replay -> frontend reconciliation -> REST scorecard consistency) and harden client reconnect state.
- **Files Created:**
  - `apps/server/tests/module05.e2e.integration.test.ts`
- **Files Modified:**
  - `apps/web/src/hooks/useMatchSocket.ts`
  - `apps/web/tests/matchCentre.unit.test.tsx`
  - `README.md`
  - `ARCHITECTURE.md`
  - `docs/DEVELOPMENT_LOG.md`
- **Hardening & Verification:**
  - Fixed `useMatchSocket` so `initialSeq` updates during live deliveries do not reset `seenSeqsRef`, `hasConnectedOnceRef`, or `subscribedMatchRef` (state now resets only on `matchId` change).
  - Added full E2E integration test verifying multi-client broadcast, illegal vs legal delivery scoring, room isolation, `lastSeq` replay, `match_status` broadcast, and REST `/scorecard` + `/balls?since=` agreement with PostgreSQL.
  - Added frontend unit coverage for `match_status` updates and mismatched `matchId` isolation.
  - Confirmed zero backend secrets (`DATABASE_URL`, `JWT_SECRET`, `service_role`, `AIza`) in `apps/web/src` and `apps/web/tests`.
- **Remaining Work & Next Module:**
  - **Module 05:** Complete.
  - **Module 06, Stage 6.1:** Completed below.
  - **Module 06, Stage 6.2:** Leaderboard APIs and real-time prediction/leaderboard updates.

---

## 2026-12-25 — Module 06, Stage 6.1: Prediction Backend Foundation

- **Objective:** Implement over-by-over prediction contracts, REST APIs, transactional over-start locking, concurrent duplicate prevention, and idempotent scoring from persisted ball data.
- **Files Created:**
  - `database/migrations/003_prediction_scoring_status.sql`
  - `apps/server/src/services/prediction.service.ts`
  - `apps/server/src/validators/prediction.validator.ts`
  - `apps/server/src/controllers/prediction.controller.ts`
  - `apps/server/src/routes/prediction.routes.ts`
  - `apps/server/tests/prediction.unit.test.ts`
  - `apps/server/tests/prediction.integration.test.ts`
- **Files Modified:**
  - `packages/shared/src/index.ts`
  - `apps/server/src/repositories/predictions.repository.ts`
  - `apps/server/src/routes/index.ts`
  - `apps/server/src/simulator/ballSimulator.ts`
  - `README.md`
  - `ARCHITECTURE.md`
  - `docs/DEVELOPMENT_LOG.md`
- **Features Implemented:**
  - `POST /api/predictions`, `GET /api/predictions/me`, `GET /api/predictions/:matchId/over/:inningsNumber/:overNumber`, `GET /api/predictions/:matchId/stats`, and admin `POST /api/predictions/:matchId/score`.
  - Transactional over-start lock (`SELECT ... FOR UPDATE` on `innings` + `hasBallInInningsOver`) and `409 DUPLICATE_PREDICTION` on `uq_predictions_user_over`.
  - Scoring (`10` exact, `3` adjacent, `0` non-adjacent) calculated strictly from persisted `balls` with `status = 'pending'` guard to prevent double-awarding, wired to `BallSimulator` on over/innings completion.
- **Remaining Work & Next Stage:**
  - **Stage 6.2:** Completed below.
  - **Stage 6.3:** Frontend auth, prediction, and leaderboard UI integration.

---

## 2026-12-25 — Module 06, Stage 6.2: Leaderboard API & Real-Time Prediction Updates

- **Objective:** Implement a ranked, paginated match leaderboard API with deterministic tie-breaking and post-commit `prediction_over_scored` WebSocket notifications.
- **Files Created:**
  - `apps/server/tests/leaderboard.unit.test.ts`
  - `apps/server/tests/leaderboard.integration.test.ts`
- **Files Modified:**
  - `packages/shared/src/index.ts`
  - `apps/server/src/repositories/predictions.repository.ts`
  - `apps/server/src/validators/prediction.validator.ts`
  - `apps/server/src/services/prediction.service.ts`
  - `apps/server/src/controllers/prediction.controller.ts`
  - `apps/server/src/routes/prediction.routes.ts`
  - `apps/server/src/websocket/wsHub.ts`
  - `apps/server/src/server.ts`
  - `README.md`
  - `ARCHITECTURE.md`
  - `docs/DEVELOPMENT_LOG.md`
- **Features Implemented:**
  - `GET /api/predictions/:matchId/leaderboard?limit=&offset=` using single-query `ROW_NUMBER()` ranking, `COUNT(*) OVER()` pagination, and deterministic tie-breaking (`total_points DESC`, `scored_predictions_count DESC`, earliest prediction `MIN(created_at) ASC`, `user_id ASC`).
  - `WsPredictionOverScoredMessage` (`type: 'prediction_over_scored'`) emitted via `WebSocketHub.broadcastPredictionOverScored` strictly after transaction commit and only when `scoredCount > 0`, with non-fatal WS error isolation.
- **Remaining Work & Next Stage:**
  - **Stage 6.3:** Completed below.
  - **Stage 6.4:** Module 06 end-to-end verification and hardening (if scheduled) or Module 07 (Fan Chat & AI Moderation).

---

## 2026-12-25 — Module 06, Stage 6.3: Frontend Prediction & Leaderboard Implementation

- **Objective:** Build frontend authentication pages (`/login`, `/signup`), JWT session management, over predictions + My Predictions UI, paginated leaderboard UI, and real-time `prediction_over_scored` WebSocket refresh.
- **Files Created:**
  - `apps/web/src/lib/auth.ts`
  - `apps/web/src/components/AuthProvider.tsx`
  - `apps/web/src/app/login/page.tsx`
  - `apps/web/src/app/signup/page.tsx`
  - `apps/web/src/components/OverPredictionsCard.tsx`
  - `apps/web/src/components/LeaderboardCard.tsx`
  - `apps/web/tests/predictionsAndLeaderboard.unit.test.tsx`
- **Files Modified:**
  - `apps/web/src/app/layout.tsx`
  - `apps/web/src/components/Navbar.tsx`
  - `apps/web/src/lib/api.ts`
  - `apps/web/src/lib/matchState.ts`
  - `apps/web/src/hooks/useMatchSocket.ts`
  - `apps/web/src/components/MatchCentreShell.tsx`
  - `README.md`
  - `ARCHITECTURE.md`
  - `docs/DEVELOPMENT_LOG.md`
- **Features Implemented:**
  - Client-side JWT session persistence with proactive `exp` expiration detection and 401 session-expiry handling.
  - Over prediction selector (`0-5`, `6-10`, `11+`) with upcoming-over windowing, over-start lock enforcement, duplicate-prediction prevention, and crowd split stats.
  - My Predictions table with pending/scored status and total earned points, plus paginated Leaderboard highlighting the signed-in fan.
  - Live refresh of My Predictions and Leaderboard upon `prediction_over_scored` WebSocket events and REST reconciliation on reconnect.
- **Remaining Work & Next Stage:**
  - **Next Stage:** Module 06 Stage 6.4 (or Module 07 — Fan Chat & AI Moderation).

---

## 2026-12-26 — Module 07, Stages 7.1–7.3: Chat Backend, Gemini Moderation & Real-Time WebSocket Chat

- **Objective:** Implement moderated fan chat persistence, fail-closed Gemini AI content moderation, and post-persistence `chat_message` WebSocket broadcasting with room isolation and history reconciliation.
- **Files Created:**
  - `database/migrations/004_chat_moderation_indexes.sql`
  - `apps/server/src/ai/moderation.service.ts`
  - `apps/server/src/validators/chat.validator.ts`
  - `apps/server/src/services/chat.service.ts`
  - `apps/server/src/controllers/chat.controller.ts`
  - `apps/server/src/routes/chat.routes.ts`
  - `apps/server/tests/chat.unit.test.ts`
  - `apps/server/tests/chat.integration.test.ts`
  - `apps/server/tests/moderation.unit.test.ts`
  - `apps/server/tests/wsChat.unit.test.ts`
  - `apps/server/tests/wsChat.integration.test.ts`
- **Files Modified:**
  - `.env.example`, `apps/server/src/config/env.ts`
  - `packages/shared/src/index.ts`
  - `apps/server/src/repositories/chat.repository.ts`
  - `apps/server/src/middleware/rateLimit.ts`
  - `apps/server/src/routes/index.ts`
  - `apps/server/src/websocket/wsHub.ts`
  - `apps/server/src/server.ts`
  - `apps/web/src/hooks/useMatchSocket.ts`
  - `apps/web/src/lib/api.ts`
  - `apps/web/src/lib/matchState.ts`
  - `apps/web/tests/matchCentre.unit.test.tsx`
  - `ARCHITECTURE.md`, `docs/PROJECT_GUIDE_AND_INTERVIEW_PREP.md`, `docs/DEVELOPMENT_LOG.md`
- **Remaining Work & Next Stage:**
  - **Stage 7.4:** Frontend Fan Chat UI integrated into Match Centre.

---

## 2026-12-26 — Module 07, Stage 7.4: Frontend Fan Chat Interface

- **Objective:** Implement `FanChatCard.tsx` integrated into `MatchCentreShell.tsx` with cursor-paginated history (`Load Older Messages` + scroll preservation), `chat_message` WebSocket live updates, reconnect REST reconciliation, and safe `422`/`429`/`503` moderation feedback.
- **Files Created:**
  - `apps/web/src/components/FanChatCard.tsx`
  - `apps/web/tests/fanChat.unit.test.tsx`
- **Files Modified:**
  - `apps/web/src/lib/api.ts`
  - `apps/web/src/components/Navbar.tsx`
  - `apps/web/src/components/MatchCentreShell.tsx`
  - `ARCHITECTURE.md`, `README.md`, `docs/PROJECT_GUIDE_AND_INTERVIEW_PREP.md`, `docs/DEVELOPMENT_LOG.md`
- **Remaining Work & Next Module:**
  - **Module 08:** AI-generated ball commentary and AI innings summaries.
