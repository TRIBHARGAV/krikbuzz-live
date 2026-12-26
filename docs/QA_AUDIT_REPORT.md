# Krikbuzz Live — Complete QA Audit Report (Stage A)

**Date:** 2026-12-25  
**Scope:** Modules 01–06 (through Stage 6.3, commit `ba51d4c`)  
**Audited URLs:** Frontend `http://localhost:3000` | Backend `http://localhost:4000`  
**Mode:** Stage A — Audit Only (zero source code or database schema modifications)

---

## 1. Executive Summary

Krikbuzz Live is **genuinely functional end-to-end** as a real full-stack application backed by Supabase PostgreSQL, Express 5, `ws` WebSockets, and Next.js 16. All 22 automated test suites (**97/97 tests**, including live Supabase integration tests), `typecheck`, `lint`, and production `build` pass. Live browser verification confirmed `/`, `/login`, `/signup`, JWT signup/login/refresh/logout, duplicate-email `409`, wrong-password `401`, and WebSocket `Live Stream` connectivity.

However, the audit uncovered **1 High-severity UI bug** (horizontal navbar overflow at the `768px` tablet breakpoint), **2 Low-severity UI polish issues**, **3 Medium-severity security hardening gaps** (no HTTP rate limiting, no WebSocket `Origin` check on `/ws` upgrade, `localStorage` JWT trade-off), and **1 workspace hygiene item** (`apps/web/next-env.d.ts` modified by `next dev`).

**Overall Stage A Verdict:** **PASS WITH MINOR FIXES RECOMMENDED** before starting Module 07.

---

## 2. Environment Status

| Check | Status | Observed Result |
| --- | --- | --- |
| Root `package.json` workspaces | **PASS** | `apps/*`, `packages/*`; `dev`, `build`, `lint`, `typecheck`, `test`, `db:migrate`, `db:seed`, `auth:create-admin` |
| `.env` configuration | **PASS** | `.env` exists; required keys present (`NODE_ENV`, `PORT`, `CLIENT_URL`, `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, etc.); no values exposed |
| Backend startup (`:4000`) | **PASS** | `tsx watch src/server.ts` listening (`databaseConfigured: true`, `authConfigured: true`, `websocketReady: true`, `simulatorAutoStart: false`) |
| Frontend startup (`:3000`) | **PASS** | Next.js `16.5.3` Turbopack ready in `116ms` |
| API Proxy (`/api/health`) | **PASS** | `http://localhost:4000/api/health` (`200`, `0.8ms`) & `http://localhost:3000/api/health` (`200`, `2.6ms`) return `{"status":"ok"}` |
| Supabase PostgreSQL | **PASS** | Live reads on `demo` scorecard & leaderboard succeeded (`200`); all 3 migrations (`001`, `002`, `003`) applied |
| Git State | **PARTIAL** | Branch `main` at `ba51d4c`; `apps/web/next-env.d.ts` dirty (`M`) due to `next dev` route type generation |

---

## 3. Pages Tested

| Route | Desktop (`1440px` / `1280px`) | Tablet (`768px`) | Mobile (`390px` / `360px`) | Status |
| --- | --- | --- | --- | --- |
| `/` (Match Centre) | Clean, 0 overflow | **FAIL** (Navbar overflows `right=1098 > 768`) | Clean, 0 overflow | **PARTIAL** |
| `/login` | Clean, 0 overflow | Not separately captured | Clean, 0 overflow | **PASS** |
| `/signup` | Clean, 0 overflow | Not separately captured | Clean, 0 overflow | **PASS** |

---

## 4. UI/UX Findings

| Finding | Severity | Status | Details |
| --- | --- | --- | --- |
| **BUG-01:** Navbar overflows at `768px` (`md:` breakpoint) | **High** | **FAIL** | Desktop nav (`hidden md:flex`) + auth controls overflow past `768px` (`Sign out` at `x=1002..1098`); `API Connected` clipped at `x=768`. |
| **BUG-02:** Desktop nav links wrap to 2 lines when signed in (`1280px`/`1440px`) | **Low** | **PARTIAL** | `Match Centre` and `Fan Chat` wrap onto 2 lines when user badge + `Sign out` appear. |
| **BUG-03:** Mobile drawer marks all 3 links `Active` simultaneously | **Low** | **PARTIAL** | `Match Centre`, `Predictions`, and `Leaderboard` all show emerald `Active` badge in mobile drawer. |
| Scoreboard, Predictions, Leaderboard, Auth cards, Accessibility | — | **PASS** | Clean light palette, readable typography, skip-to-content link, loading skeletons, empty states, and alert roles all verified. |

---

## 5. Functional Test Results

| Journey | Status | Execution Method & Notes |
| --- | --- | --- |
| **Journey 1: New Fan** (Signup -> Persist on reload -> Predictions/Leaderboard -> Logout -> Duplicate `409` -> Wrong password `401` -> Login) | **PASS** | Executed live in browser on `http://localhost:3000` with isolated test user (`qa.audit.1798206980379@example.com`); 0 console errors. |
| **Journey 2: Prediction System** (Submit -> Persist -> Duplicate `409` -> Over lock `409`) | **PASS** *(via Supabase Integration)* / **NOT TESTED** *(browser mutation skipped to preserve `demo`)* | Verified end-to-end against live Supabase in `prediction.integration.test.ts` (including concurrent duplicate `201`/`409` and over lock after first ball). |
| **Journey 3: Live Match Updates** (2 clients, commit-before-broadcast, disconnect/reconnect, `lastSeq` replay, no gaps/dups) | **PASS** *(via Supabase E2E Integration)* | Verified in `module05.e2e.integration.test.ts` & `wsBroadcastReplay.integration.test.ts` against live Supabase + `ws`; live browser `Live Stream` badge verified on `/`. |
| **Journey 4: Prediction Scoring & Leaderboard** (Over completion, `10`/`3`/`0` scoring, idempotency, `prediction_over_scored`, ranking & pagination) | **PASS** *(via Supabase Integration)* | Verified in `leaderboard.integration.test.ts` against live Supabase + Express + `ws`. |

---

## 6. API Test Results

| Endpoint | Verified Behavior | Status |
| --- | --- | --- |
| `GET /api/health` | `200` `{"status":"ok"}` | **PASS** |
| `POST /api/auth/signup` | `201` (`fan` forced, no `passwordHash`), `409` duplicate email, `400` invalid input | **PASS** |
| `POST /api/auth/login` | `200` `{token, user}`, `401` invalid credentials | **PASS** |
| `GET /api/matches`, `/:id`, `/:id/balls`, `/:id/scorecard`, `/:id/players` | `200` persisted data, `404` missing match, `since` ascending order | **PASS** |
| `POST /api/predictions` | `201` valid, `401` unauth, `400` invalid bucket/innings, `404` missing match, `409` duplicate & over lock | **PASS** |
| `GET /api/predictions/me` | `200` user match predictions, `401` unauth | **PASS** |
| `GET /api/predictions/:matchId/over/:inningsNumber/:overNumber` | `200` over predictions, `404` missing match | **PASS** |
| `GET /api/predictions/:matchId/stats` | `200` bucket counts & pending/scored totals | **PASS** |
| `GET /api/predictions/:matchId/leaderboard` | `200` ranked + paginated (`limit`, `offset`, `totalEntries`, `hasMore`), `400` invalid pagination, `404` missing match | **PASS** |
| `POST /api/predictions/:matchId/score` | `200` idempotent scoring (`admin` only), `401` unauth, `403` fan forbidden, `409` incomplete over | **PASS** |

---

## 7. Database Findings

- **Status:** **PASS**
- All foreign keys, `CHECK` constraints (`total_runs = runs_off_bat + extras`, illegal wide/no-ball `is_legal_delivery = FALSE`, `wickets <= 10`), `UNIQUE` constraints (`(match_id, seq)`, `(match_id, idempotency_key)`, `(match_id, user_id, innings_number, over_number)`), and indexes (`idx_balls_innings_over`, `idx_predictions_match_over_status`, etc.) are in place across migrations `001`, `002`, and `003`.
- Transactional locking (`SELECT ... FOR UPDATE` on `innings` and pending `predictions`) prevents score corruption, sequence collisions, late over predictions, and double-scoring.

---

## 8. WebSocket Findings

- **Status:** **PASS** (Single-instance)
- `/ws` upgrade path enforcement (`404` on other paths), Zod message validation (`subscribe`, `unsubscribe`, `ping`), room isolation, `30s` heartbeat pruning, `1 MiB` `bufferedAmount` slow-consumer termination, `replayingRooms` buffered handover, `prediction_over_scored` post-commit single-emit, and graceful `1001` shutdown all verified.
- **Limitation:** Rooms are stored in-memory (`Map`) on a single Node.js instance. Multi-instance horizontal scaling requires **Redis Pub/Sub** (planned Module 10+).

---

## 9. Security Findings

| ID | Severity | Finding | Recommended Fix |
| --- | --- | --- | --- |
| **SEC-01** | **Medium** | No HTTP rate limiting on `/api/auth/*` or `POST /api/predictions` (`NO_RATE_LIMITER`). | Add `express-rate-limit` on `/api/auth` (brute-force protection) and `POST /api/predictions`. |
| **SEC-02** | **Medium** | `WebSocketHub` checks `requestPath === '/ws'` on upgrade, but does not validate `req.headers.origin` against `allowedOrigins` (`CORS` only protects HTTP routes). | Validate `req.headers.origin` during `server.on('upgrade')` when `Origin` is present, rejecting disallowed origins with `403`. |
| **SEC-03** | **Low** | JWT stored in `localStorage` (`krikbuzz_auth_session`); exposed if an XSS vulnerability is ever introduced. | Acceptable for current Bearer-token SPA architecture; ensure strict output escaping/CSP or migrate to `HttpOnly` cookies later. |
| **SEC-04** | **Informational** | Frontend secret scan (`DATABASE_URL`, `JWT_SECRET`, `service_role`, `AIza`) returned `CLEAN_FRONTEND_SECRETS` (0 matches). `helmet`, `bcryptjs`, `HS256` JWT validation, parameterized SQL, and `errorHandler` masking all pass. | No action required. |

---

## 10. Performance Findings

- **API Latencies (measured locally against remote Supabase):**
  - `/api/health`: `0.8ms`, `/api/matches/demo/scorecard`: `2.35s` (cold Supabase pool/TLS; subsequent calls `~180–390ms`), `/api/predictions/demo/leaderboard`: `390ms`.
- **Frontend:** Clean Turbopack build (`/`, `/login`, `/signup`), no unbounded polling, and single WebSocket connection per active match.
- **Scale Caveat:** 100k concurrent-user readiness is **not claimed**; requires Redis Pub/Sub, PgBouncer/pool tuning, leaderboard caching, and k6/Artillery load testing in `tests/load/`.

---

## 11. Automated Test Results

| Command | Result | Exact Details |
| --- | --- | --- |
| `npm run typecheck` | **PASS** | `@krikbuzz/shared`, `@krikbuzz/server`, `@krikbuzz/web` (`tsc` exit `0`) |
| `npm run lint` | **PASS** | ESLint across all 3 workspaces (exit `0`) |
| `npm run build` | **PASS** | Shared + Server `tsc` + Next.js `16.5.3` Turbopack (`/`, `/_not-found`, `/login`, `/signup`) |
| `npm run test` | **PASS** | **22/22 test files, 97/97 tests, 0 skipped** (`@krikbuzz/server`: 20 files / 86 tests in 37.17s; `@krikbuzz/web`: 2 files / 11 tests in 172ms) |
| Playwright E2E | **NOT TESTED** | `PLAYWRIGHT_NOT_INSTALLED` (reported before proposing installation) |

---

## 12. Bugs Discovered (Reproduction & Fixes)

1. **BUG-01 (High): Tablet Navbar Horizontal Overflow at `768px`**
   - *Repro:* Open `http://localhost:3000/` at `768x1024`.
   - *Expected:* Mobile hamburger menu or compact navbar fits within `768px`.
   - *Actual:* `hidden md:flex` activates full desktop nav + auth controls, overflowing to `x=1098` and clipping `API Connected`.
   - *File:* `apps/web/src/components/Navbar.tsx`
   - *Suggested Fix:* Change desktop nav breakpoint from `md:` (`768px`) to `lg:` (`1024px`) and keep the hamburger drawer active below `lg:`.

2. **BUG-02 (Low): Signed-in Desktop Navbar Link Wrapping**
   - *Repro:* Sign in on `http://localhost:3000/` at `1280x800` or `1440x900`.
   - *Expected:* All nav items stay single-line.
   - *Actual:* `Match Centre` and `Fan Chat` wrap onto 2 lines.
   - *File:* `apps/web/src/components/Navbar.tsx`
   - *Suggested Fix:* Add `whitespace-nowrap` to nav link items and `shrink-0` on badges.

3. **BUG-03 (Low): Mobile Drawer Displays `Active` on All Links**
   - *Repro:* Open mobile menu at `360x740` or `390x844`.
   - *Expected:* Only the current section or neutral badge is shown.
   - *Actual:* `Match Centre`, `Predictions`, and `Leaderboard` all show `Active`.
   - *File:* `apps/web/src/components/Navbar.tsx`
   - *Suggested Fix:* Track active hash/route or show `Active` only for the active route/section.

4. **HYGIENE-01 (Low): `apps/web/next-env.d.ts` Modified by `next dev`**
   - *Repro:* Run `npm run dev` after adding `/login` and `/signup`.
   - *File:* `apps/web/next-env.d.ts`
   - *Suggested Fix:* Restore via `git checkout -- apps/web/next-env.d.ts` before committing Stage B fixes if the diff is only `.next/dev` type paths.

---

## 13. Browser Evidence Screenshots

Captured by `QA Browser Auditor` in `/Users/thirumalasettinagatribhargav/.gemini/antigravity/brain/93353953-692f-46ff-aabe-ab4ecd267c65/browser_sandbox/screenshots/`:
- `step_8.png` / `step_40.png`: Desktop `1440x900` (signed out & signed in after reload)
- `step_10.png`: Laptop `1280x800`
- `step_12_shot_1.png`: Tablet `768x1024` (**shows BUG-01 navbar overflow**)
- `step_16_shot_1.png` / `step_18_shot_3.png`: Mobile `390x844` & `360x740`
- `step_26_shot_1.png` / `step_28_shot_1.png`: `/login` & `/signup`
- `step_36.png`, `step_46.png`, `step_48.png`: Validation, duplicate `409`, wrong password `401`

---

## 14. Prioritized Fixes (For Stage B Approval)

1. **P0 (High):** Fix `768px` tablet navbar overflow in `apps/web/src/components/Navbar.tsx` (`md:` -> `lg:` + `whitespace-nowrap`).
2. **P1 (Medium):** Add WebSocket `Origin` validation on `/ws` upgrade in `apps/server/src/websocket/wsHub.ts`.
3. **P1 (Medium):** Add `express-rate-limit` on `/api/auth` and `POST /api/predictions` in `apps/server`.
4. **P2 (Low):** Refine mobile drawer `Active` badge in `apps/web/src/components/Navbar.tsx`.

---

## 15. Remaining Limitations

- Single-instance WebSocket rooms (no Redis Pub/Sub yet).
- No Playwright browser E2E suite installed (`PLAYWRIGHT_NOT_INSTALLED`).
- Fan Chat, AI Moderation, Gemini Commentary/Q&A, PWA Offline, Voice Q&A, and Push Notifications are future modules (07–11).

---

## 16. Module 06 Completion Assessment

**Module 06 (Stages 6.1–6.3): COMPLETE (Functional & Verified).**  
Backend predictions, over-start locking, idempotent scoring, ranked/paginated leaderboard, post-commit `prediction_over_scored` WebSocket events, and frontend auth/predictions/leaderboard UI all work together cleanly. Fixing `BUG-01` (`768px` navbar) in Stage B is recommended before moving on.

---

## 17. Module 07 Readiness Assessment

**Module 07 (Real-Time Fan Chat & AI Moderation): READY AFTER STAGE B UI/SECURITY FIXES.**  
The `chat_messages` table, `requireFan` auth middleware, `WebSocketHub` match rooms, and `Navbar` `Fan Chat` placeholder are already in place. Applying P0 (`Navbar.tsx` `768px` fix) and P1 (`ws` origin check + rate limiting) in Stage B will give Module 07 a hardened foundation.
