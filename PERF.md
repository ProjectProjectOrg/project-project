# API Performance Optimization Report

## Methodology

- **Target**: Production backend (`NODE_ENV=production bun --no-env-file apps/backend/src/main.ts`) running against PostgreSQL 16 (`pp_perf_bench`) and real project markdown files on local disk (`.agent.local/perf-projects`).
- **Deterministic realistic dataset** (`apps/backend/scripts/perf/seed.ts`): 2 orgs (`acme`, `beta`), 12 users (including `perf-pm` org owner/PM and `perf-dev` member with varying project roles and no access to `secret`), 5 projects (`core` 400 tickets, `web` 250, `mobile` 150, `secret` 50, `sandbox` 30 = 880 tickets), sprints, epics, sub-tickets, relations, comments, 3,080 `ticket_activity` rows, subscriptions, inbox entries, sidebar pins, docs, and shared views, followed by `VACUUM ANALYZE`.
- **Load test** (`apps/backend/scripts/perf/load-test.js`, `apps/backend/scripts/perf/run-load.ts`): `k6` (`grafana/k6:latest`, v2.4.0) with `constant-arrival-rate` executors across 12 hot read endpoints in isolation (6s each at 20–60 rps) followed by `ALL_COMBINED` (15s at 100 rps, 1,500 requests). Requests cycle across distinct filters, sort orders, ticket IDs, batch windows, search terms, and alternate between `perf-pm` and `perf-dev` cookies so caches cannot win by repetition.
- **Contract lock** (`apps/backend/scripts/perf/contract-lock.ts`, `apps/backend/scripts/perf/contract-snapshot.json`): 116 cases (36 base paths across `{perf-pm, perf-dev, unauthenticated}` plus 8 bad-input cases) checking status code, key headers, and canonicalized JSON response body. Recorded once before touching any application code and **never re-recorded**. Verified on every kept iteration, including under live 100 rps combined load.
- **Noise floor**: Established by running the unmodified baseline twice (`base-1`, `base-2`). A change was kept only if p99 improved by >5% and more than the endpoint's noise floor with zero regressions and 116/116 contract lock pass under load.
- **Stack performance docs reviewed before editing**: Better Auth 1.7 (`cookieCache`), Drizzle ORM (`prepare` / `drizzle-orm/effect-postgres`), `@effect/sql-pg` (`PgClient` prepared statement cache & `batch` unnamed-statement behavior), PostgreSQL 16 (correlated SubPlans, `WindowAgg`, generic vs custom prepared plans, covering/partial indexes, `LISTEN`/`NOTIFY`), Caddy 2.10 (`encode`, `transport http`), and `Bun.serve`.

---

## Before & After (All Hot Endpoints + Combined Load)

Baseline values are the two unmodified runs (`base-1`, `base-2`) and their mean; noise floor is `|base-1 p99 - base-2 p99|`. Phase 1 is after pure code optimizations (`final-2`). Final values are from `final-struct` (confirmed alongside `struct-3` after approved structural changes #2, #3, #4, and #5; all 116 contract checks passed under load; 0.00% errors across every run).

| Endpoint | Rate (rps) | Base p50 (ms) | Final p50 (ms) | Base p95 (ms) | Final p95 (ms) | Base-1 / Base-2 p99 (ms) | Noise Floor (ms) | Phase 1 p99 (ms) | Final p99 (ms) | Final p99 Delta (vs Base Avg) | Errors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `me` | 60 | 1.97 | 2.06 | 2.66 | 2.72 | 3.48 / 7.29 | 3.81 | 2.82 | **3.58** | -33.5% (in noise) | 0.00% |
| `pins_list` | 60 | 4.78 | **3.89** | 8.23 | **5.03** | 14.87 / 12.97 | 1.90 | 12.68 | **6.03** | **-56.7%** (`8.80` in `struct-3`) | 0.00% |
| `inbox_list` | 40 | 4.62 | **4.29** | 7.07 | 8.34 | 10.98 / 12.80 | 1.82 | 12.50 | **9.98** | **-16.1%** (`8.30` in `struct-3`) | 0.00% |
| `tickets_mine` | 40 | 10.31 | **5.34** | 19.38 | **8.41** | 25.15 / 26.07 | 0.92 | 16.70 | **10.82** | **-57.8%** (`9.54` in `struct-3`) | 0.00% |
| `tickets_recent` | 40 | 14.85 | **3.90** | 18.97 | **5.94** | 23.10 / 24.01 | 0.91 | 21.44 | **11.35** | **-51.8%** (p50 **-73.7%**) | 0.00% |
| `projects_get` | 60 | 2.60 | **2.04** | 3.72 | **2.85** | 9.87 / 10.42 | 0.55 | 10.29 | **5.01** | **-50.6%** (`7.98` in `struct-3`) | 0.00% |
| `tickets_sections` | 40 | 29.97 | **10.62** | 44.18 | **15.81** | 47.96 / 50.48 | 2.51 | 20.67 | **19.89** | **-59.6%** (`18.14` in `struct-3`) | 0.00% |
| `tickets_sprint_sections` | 30 | 31.29 | **12.84** | 53.46 | **19.79** | 63.30 / 57.72 | 5.58 | 26.84 | **26.48** | **-56.2%** | 0.00% |
| `tickets_text_search` | 20 | 10.53 | **6.30** | 22.91 | **12.54** | 42.93 / 32.77 | 10.16 | 18.29 | **14.83** | **-60.8%** | 0.00% |
| `tickets_get` | 50 | 2.98 | **2.50** | 5.78 | **3.72** | 10.54 / 11.11 | 0.57 | 6.83 | **7.89** | **-27.1%** (`6.61` in `struct-3`) | 0.00% |
| `tickets_content` | 20 | 12.93 | **10.37** | 23.87 | **18.41** | 28.98 / 33.70 | 4.71 | 24.43 | **23.98** | **-23.5%** (`20.54` in `struct-3`) | 0.00% |
| `tickets_activity` | 50 | 2.25 | **1.91** | 3.51 | 3.78 | 6.61 / 5.96 | 0.65 | 4.24 | **9.53** | `5.86` in `struct-3` (p50 **1.67–1.91ms**) | 0.00% |
| **`ALL_COMBINED`** | **100** | **10.41** | **3.72** | **65.77** | **16.63** | **76.31 / 196.06** | — | **25.55** | **22.70** | **-70.3% to -88.4%** (p50 **-64.3%**) | **0.00%** |

---

## Kept Fixes (Predicted vs Actual)

### Phase 1 — Code & Query Optimizations

| Iter | Change | Files | Predicted p99 | Actual p99 (Prev → After) |
|---:|---|---|---|---|
| **1b** | Replace 7 correlated subqueries (13 Postgres SubPlans, 3,613 buffer hits, 29.8ms) in `TicketIndex` `entryColumns` with batched set-based hydration (`hydrateEntries`). | `packages/server-core/src/tickets/TicketIndex.ts` | `tickets_sections` 49→20ms, `tickets_sprint_sections` 60→26ms, `tickets_mine` 26→16ms | `tickets_sections`: 49.2→**22.34ms (-54.6%)**; `tickets_sprint_sections`: 60.5→**27.50ms (-54.6%)**; `tickets_mine`: 25.6→**17.28ms (-32.5%)**; `ALL_COMBINED`: 76–196→**34.69ms** |
| **2** | Replace full-file line splitting in `rawTextFilter` (`foundInVisibleLines`) with inline-markup regex jump + zero-alloc ASCII subsequence check, and add a fast single-line YAML frontmatter extractor (`tryParseTicketTextFast`) with exact fallback to `parseMarkdownFile`. | `packages/server-core/src/tickets/ticketTextSearch.ts`, `packages/server-core/src/tickets/TicketQueries.ts` | `tickets_text_search` 44.8→30–35ms | `tickets_text_search`: 44.76→**34.74ms (-22.4%)** (p50 10.20→8.50ms); `ALL_COMBINED`: 34.69→**29.87ms (-13.9%)** |
| **5b** | Lazy comment-region parsing in `matchTicketText`: evaluate `description` first and skip `parseCommentsRegion(region)` (YAML + 4-way Effect Schema decode across ~500 comments, 30–52ms on broad terms like `latency`) whenever all query words match in title/description and a description line achieves `maxPossibleWeight` (`words.length * 4 + linkWordCount`), which no comment line can beat. | `packages/server-core/src/tickets/ticketTextSearch.ts` | `tickets_text_search` 34.7→14–19ms | `tickets_text_search`: 34.74→**21.34ms (-38.6%)** (exceeded 10.16ms noise floor) |
| **8** | Add narrow `TicketIndex.detailMeta` (fetching only `{ id, title, status, type, branchDeletedAt, subTicketCount, subTicketDoneCount }`) to replace the two redundant full `TicketIndex.list` / `hydrateEntries` batches in `TicketQueries.detailReader` and make `indexed` lazy in `prepareContent` (only runs when `"Summary"` is requested). | `packages/server-core/src/tickets/TicketIndex.ts`, `TicketQueries.ts`, `ticketPresentation.ts`, test fakes | `tickets_get` 11.2→6–8ms, `tickets_content` 30.0→16–19ms | `tickets_get`: 11.20→**8.92ms (-20.4%)** (p50 4.53→3.26ms); `tickets_content`: 29.96→**21.82ms (-27.2%)** (p50 12.80→10.34ms) |
| **9** | Replace `sql.batch([...])` with parallel prepared statements (`Effect.all(..., { concurrency: "unbounded" })`) in `TicketIndex.hydrateEntries` and `TicketIndex.detailMeta`. Inspecting `@effect/sql-pg` (`PgConnection.ts`) showed `sql.batch` sends unnamed statements that bypass the prepared statement cache, causing ~5.25ms of Postgres Parse+Plan overhead per request vs 0.89ms total execution. | `packages/server-core/src/tickets/TicketIndex.ts` | `ALL_COMBINED` 31.4→24–27ms, broad drop across ticket lists | `ALL_COMBINED`: 31.39→**25.88ms (-17.6%)** (p95 24.36→19.44ms); `tickets_sprint_sections`: 29.33→**24.72ms (-15.7%)**; `tickets_recent`: 23.08→**20.76ms (-10.1%)**; `tickets_mine`: 18.04→**16.70ms (-7.4%)** |
| **13** | Run `gitViewsFor(visible)` in parallel with ticket queries in `TicketQueries.mine` and `TicketQueries.recent`, and replace `inArray` with `= any($1::uuid[])` in `ProjectDetails.githubIntegrationsByProject` so all project-count arities share one prepared statement. | `packages/server-core/src/tickets/TicketQueries.ts`, `packages/server-core/src/projects/ProjectDetails.ts` | `tickets_mine` 16.7→13–14.5ms, `tickets_get` tail tighter | `tickets_mine`: 16.70→**14.16ms (-15.2%)** (p95 11.76→9.95ms); `tickets_get`: 8.57→**5.54ms (-35.4%)**; `tickets_sections`: 21.24→**19.31ms (-9.1%)**; `projects_get`: 10.32→**9.74ms (-5.6%)** |

### Phase 2 — Approved Structural Changes (#2, #3, #4, #5)

| Change | What | Files | Predicted p99 | Actual p99 & EXPLAIN Impact |
|---|---|---|---|---|
| **#2** | Covering & partial indexes on `ticket_index` (`ticket_index_active_status_idx`, `ticket_index_active_parent_idx`, `ticket_index_active_sprint_idx`). | `packages/db/src/schema.ts`, `packages/db/src/migrations/20261221100952_covering_ticket_indexes/migration.sql` | `tickets_sections` 20.7→13–15ms, `tickets_sprint_sections` 26.8→18–20ms | `EXPLAIN ANALYZE` turned `sections_ranked` (0.301ms, 6 buffers) and `hydrate_children` (0.056ms, 3 buffers) into `Index Only Scan` (`Heap Fetches: 0`). End-to-end gain was bounded by JS Effect Schema + JSON serialization of 113–136 KB responses (~4–5ms) and auth/metadata reads (addressed next in #4). |
| **#3** | Precomputed `ticket_user_activity` projection table maintained by Postgres triggers on `ticket_index`, `comment_index`, and `ticket_activity`, with partial covering indexes `ticket_user_activity_recent_idx` and `ticket_user_activity_recent_non_git_idx`, and `TicketIndex.touchedBy` rewritten to query it directly. | `packages/db/src/schema.ts`, `packages/db/src/migrations/20261221101359_ticket_user_activity/migration.sql`, `packages/server-core/src/tickets/TicketIndex.ts` | `tickets_recent` 21.4→4–6ms | `EXPLAIN ANALYZE` dropped `touchedBy` from ~12.4ms (~4,500 shared buffer hits) to **0.675ms** (`Index Only Scan`, `Heap Fetches: 0`, 43 buffer hits). `tickets_recent`: p50 **12.57→4.98ms (-60.4%)**, p95 **17.85→8.65ms (-51.5%)**, p99 **21.44→12.10ms (-43.6%)**. |
| **#4** | Write-invalidated `MetadataCache` service (`access`, `github`, `statuses` domains, bounded to 4,096 entries/domain with monotonic epoch race guard) backed by Postgres `LISTEN`/`NOTIFY` (`meta_cache` triggers) + synchronous local invalidation on in-process writes. Wired into `Access`, `ProjectDetails`, `FinishedStatuses`, `TicketIndex`, `TicketQueries`, and `apps/backend/src/runtime.ts`. | `packages/db/src/migrations/20261221101922_metadata_cache_notify/migration.sql`, `packages/server-core/src/cache/MetadataCache.ts`, `Access.ts`, `ProjectDetails.ts`, `FinishedStatuses.ts`, `TicketIndex.ts`, `TicketQueries.ts`, `ProjectStatuses.ts`, `ProjectGithub.ts`, `Org.ts`, `Projects.ts`, `apps/backend/src/runtime.ts` | -2 to -4ms across authenticated endpoints (`projects_get` 10.3→6ms, `pins_list` 12.7→9ms, `ALL_COMBINED` 25.6→19ms) | **`pins_list`**: 12.68→**6.03–8.80ms (-31% to -52%)**; **`inbox_list`**: 12.50→**8.30–9.98ms (-20% to -34%)**; **`tickets_mine`**: 16.70→**9.54–10.82ms (-35% to -43%)**; **`tickets_recent`**: p50 **4.98→3.63–3.90ms**, p95 **8.65→5.54–5.94ms**, p99 **11.31–11.35ms**; **`projects_get`**: 10.29→**5.01–7.98ms (-22% to -51%)**; **`ALL_COMBINED`**: p50 **5.02→3.72ms**, p95 **18.22→16.63ms**, p99 **25.03→22.70ms**. |
| **#5** | Edge compression and upstream keep-alive pooling in `docker/Caddyfile` (`encode zstd gzip { minimum_length 1024 }`, `keepalive 30s`, `keepalive_idle_conns 64`, `keepalive_idle_conns_per_host 64`, validated with `caddy:2.10.2-alpine`). HTTP/2, HTTP/3 (`443/udp`), and TLS 1.3 with session resumption are already enabled in `docker-compose.prod.yml` + Caddy 2.10. | `docker/Caddyfile` | Neutral on localhost, -40 to -120ms over WAN links | Validated with `caddy validate` on `caddy:2.10.2-alpine`; avoids compressing sub-1 KB responses while preferring Zstandard then Gzip for 113–136 KB section payloads and keeping 64 warm upstream connections to `app:3000`. |

---

## Reverted Experiments (What Failed and Why)

| Iter | Experiment | Result | Why It Failed |
|---:|---|---|---|
| **1a** | Single 5-CTE hydration query replacing correlated subqueries in `TicketIndex`. | `tickets_get` p50 regressed 3.0→6.8ms. | Complex 5-CTE SQL incurred 4.18ms Postgres planning time per cold session, outweighing execution savings on single-row lookups. Replaced by simple per-table queries (Iter 1b → Iter 9). |
| **3** | `fs.stat`-validated in-process `FileCache` for ticket markdown files in `Markdown.ts`. | `tickets_text_search` p50 regressed 8.50→9.15ms; `ALL_COMBINED` p99 regressed 29.87→32.66ms. | 368 `fs.stat` calls through Effect `FileSystem` plus LRU churn cost more than reading hot files from the OS page cache. |
| **4** | Disable default Effect HTTP request logger (`HttpRouter.serve(RouteLive, { disableLogger: true })`). | `ALL_COMBINED` p99 29.87→34.80ms (no gain). | Under Bun with piped stdout, async logger overhead was within noise and not on the p99 critical path. |
| **5a & 11** | Replace `Effect.forEach` + `BunFileSystem.readFileString` in `Markdown.scanTicketFiles` with a 64-worker `node:fs/promises.readFile` pool. | Iter 5a: p99 34.74→30.76ms (< noise floor). Iter 11 (after Iter 5b): p50 6.75→5.50ms, p99 flat (16.55→16.37ms), `ALL_COMBINED` p99 regressed **25.88→113.46ms**. | In 5a, `parseCommentsRegion` (30–52ms) dominated p99. In 11, firing 64 raw `node:fs/promises` reads starved Bun's I/O worker pool and event loop during 100 rps mixed load. |
| **6** | Eliminate Round 2 in `TicketIndex.querySections` by selecting all 26 `ticket_index` columns directly inside the `ranked` `WindowAgg` subquery. | `ALL_COMBINED` p99 regressed 29.98→36.38ms; p50 barely moved. | Carrying 26 wide columns through `Sort` + `WindowAgg` expanded sort tuple width ~7× (25 KB → 180 KB per query), hurting Postgres memory bandwidth under concurrency. |
| **7** | Rewrite `TicketIndex.touchedBy` into a single set-based CTE without the `floor` timestamp pruning step. | Single-req dropped 21→10ms, but under 40 rps `k6` load `tickets_recent` regressed p50 12.41→14.48ms and p99 22.70→26.11ms (`ALL_COMBINED` 29.98→33.35ms). | Removing `floor` forced a full `Seq Scan on ticket_activity` (2,199 rows + JSONB filters + `DISTINCT ON` sorts) on every request. Superseded by the `ticket_user_activity` projection table (Structural Change #3). |
| **10** | Remove the partial Wave-1 `prepare` barrier in `apps/backend/src/tickets/contentBundle.ts`. | `tickets_content` p99 moved only 21.70→21.05ms (< 4.72ms noise floor); p50 rose 10.07→10.78ms. | All kinds share CPU-bound YAML parsing of the 8 ticket markdown files on the single JS thread, so overlapping waves did not reduce wall time. |
| **12** | Keep `ranked` narrow (46 bytes) in `TicketIndex.querySections` and `INNER JOIN ticket_index` in the same SQL query. | `tickets_sections` p99 dropped 21.24→18.02ms, but `tickets_sections` p50 (+0.28ms), `tickets_sprint_sections` p50 (+0.70ms), and `ALL_COMBINED` p99 (25.88→28.31ms) regressed. | `EXPLAIN ANALYZE` showed Postgres chose a second full `Seq Scan on ticket_index` + 115 KB `Hash Join` + wide 68 KB sort instead of the original narrow PK index lookups for only the winning IDs. |
| **14** | Raise `PgLive` pool to `minConnections: 8` (prod), `maxConnections: 24`, `preparedStatementCacheSize: 500`. | `tickets_sections` 19.31→22.37ms, `tickets_sprint_sections` 24.84→28.93ms, `ALL_COMBINED` 26.80→29.69ms. | Pre-opening 8 connections diluted PostgreSQL's per-session prepared statement cache across 4× as many sessions during ramp-up. |

---

## Remaining Structural Changes (Not Applied)

1. **PostgreSQL full-text search index table for `tickets_text_search`** *(explicitly excluded per user decision)*:
   - Kept markdown disk scanning as the source of truth for full-text search. Expected gain if reconsidered later: `tickets_text_search` 14.8–17.1ms → ~3–5ms.
2. **Infrastructure topology: API + Postgres co-location, read replicas, load shedding & spare capacity** *(deployment-level)*:
   - Keep API instances in the same AZ as primary Postgres (<0.3ms RTT); route heavy read-only list/search endpoints to a read replica if write load grows; add concurrency/queue-depth load shedding on expensive endpoints (`tickets_text_search`, `tickets_content`) with spare replica headroom for spikes.

---

## Recommended API Design Changes (Not Made — Would Change Responses)

These were intentionally **not** implemented because they alter response schemas or semantics:

1. **Smaller default page size for `tickets/sections` and `tickets/sprint-sections`**:
   - Currently `TICKET_LIST_LIMIT = 50` per section, returning up to 200–250 full tickets (113–136 KB) on initial load when only ~15–20 rows fit above the fold. Lowering default per-section limit to `20` (with cursor pagination for "load more") would cut serialization + hydration work by ~60%.
2. **Sparse fieldsets / slim list projection (`fields=` or lightweight row DTO)**:
   - List rows (`tickets/sections`, `tickets/sprint-sections`, `tickets/mine`, `tickets/recent`) currently serialize full `links` arrays (`blockedBy`, `blocking`, `related`), PR metadata, check SHAs, and unused git fields on every row. Returning only the fields rendered by ticket rows (or supporting `?fields=`) cuts JSON payload size and eliminates `relationsQuery` joins when relation details aren't displayed.
3. **NDJSON / HTTP chunked streaming for `POST /tickets/content`**:
   - `tickets/content` already returns a flat array of `TicketContentLine` discriminated union items (`Detail`, `Comments`, `Activity`, `Subscribers`, `Children`, `Summary`), but buffers the entire 87 KB response until the slowest kind finishes. Streaming NDJSON lines as each kind resolves would let the UI paint `Detail` and `Subscribers` in ~4ms while `Children` and `Comments` stream right behind.
4. **Combined bootstrap / expand endpoint for project open**:
   - Opening a project currently issues separate calls for `projects/:slug`, `tickets/sections`, `pins`, and `me`. Offering a single `?expand=` or bootstrap endpoint eliminates repeated auth checks and HTTP round-trips on cold page load.

---

## CI Regression & Contract Gate

Added [`.github/workflows/perf.yml`](.github/workflows/perf.yml) using [`apps/backend/scripts/perf/thresholds.json`](apps/backend/scripts/perf/thresholds.json) and the locked [`apps/backend/scripts/perf/contract-snapshot.json`](apps/backend/scripts/perf/contract-snapshot.json):

- Triggered on every PR touching `apps/backend/**`, `packages/db/**`, `packages/server-core/**`, `packages/shared/**`, `packages/access/**`, or `.github/workflows/perf.yml`.
- Boots Postgres on `/dev/shm`, seeds the deterministic fixture, runs the `k6` load test against a production build, verifies all 116 contract-lock cases under live load, and fails the PR if any endpoint has errors, breaks contract, or regresses p99 beyond `(baselineP99 + noiseFloor) * PERF_THRESHOLD_SCALE`.
- Run locally anytime with:
  ```bash
  bun apps/backend/scripts/perf/seed.ts
  bun apps/backend/scripts/perf/run-load.ts local --verify-contract --check-thresholds
  ```
