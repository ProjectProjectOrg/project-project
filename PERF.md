# API Performance Optimization Report

## Methodology

- **Target**: Production backend (`NODE_ENV=production bun --no-env-file apps/backend/src/main.ts`) running against PostgreSQL 16 (`pp_perf_bench`) and real project markdown files on local disk (`.agent.local/perf-projects`).
- **Deterministic realistic dataset** (`apps/backend/scripts/perf/seed.ts`): 2 orgs (`acme`, `beta`), 12 users (including `perf-pm` org owner/PM and `perf-dev` member with varying project roles and no access to `secret`), 5 projects (`core` 400 tickets, `web` 250, `mobile` 150, `secret` 50, `sandbox` 30 = 880 tickets), sprints, epics, sub-tickets, relations, comments, 3,080 `ticket_activity` rows, subscriptions, inbox entries, sidebar pins, docs, and shared views, followed by `ANALYZE`.
- **Load test** (`apps/backend/scripts/perf/load-test.js`, `apps/backend/scripts/perf/run-load.ts`): `k6` (`grafana/k6:latest`, v2.4.0) with `constant-arrival-rate` executors across 12 hot read endpoints in isolation (6s each at 20–60 rps) followed by `ALL_COMBINED` (15s at 100 rps, 1,500 requests). Requests cycle across distinct filters, sort orders, ticket IDs, batch windows, search terms, and alternate between `perf-pm` and `perf-dev` cookies so caches cannot win by repetition.
- **Contract lock** (`apps/backend/scripts/perf/contract-lock.ts`, `apps/backend/scripts/perf/contract-snapshot.json`): 116 cases (36 base paths across `{perf-pm, perf-dev, unauthenticated}` plus 8 bad-input cases) checking status code, key headers, and canonicalized JSON response body. Recorded once before touching any application code and **never re-recorded**. Verified on every kept iteration, including under live 100 rps combined load.
- **Noise floor**: Established by running the unmodified baseline twice (`baseline-1`, `baseline-2`). A change was kept only if p99 improved by >5% and more than the endpoint's noise floor with zero regressions and 116/116 contract lock pass under load.
- **Stack performance docs reviewed before editing**: Better Auth 1.7 (`cookieCache`), Drizzle ORM (`prepare` / `drizzle-orm/effect-postgres`), `@effect/sql-pg` (`PgClient` prepared statement cache & `batch` unnamed-statement behavior), PostgreSQL 16 (correlated SubPlans, `WindowAgg`, generic vs custom prepared plans, covering/partial indexes), and `Bun.serve`.

---

## Before & After (All Hot Endpoints + Combined Load)

Baseline values are the two unmodified runs (`base-1`, `base-2`) and their mean; noise floor is `|base-1 p99 - base-2 p99|`. After values are from `final-2` (all 116 contract checks passed under load; 0.00% errors across every run).

| Endpoint | Rate (rps) | Base p50 (ms) | After p50 (ms) | Base p95 (ms) | After p95 (ms) | Base-1 / Base-2 p99 (ms) | Noise Floor (ms) | After p99 (ms) | p99 Delta (vs Base Avg) | Errors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `me` | 60 | 1.97 | 1.92 | 2.66 | 2.56 | 3.48 / 7.29 | 3.81 | **2.82** | -47.6% (in noise) | 0.00% |
| `pins_list` | 60 | 4.78 | 4.79 | 8.23 | 6.41 | 14.87 / 12.97 | 1.90 | **12.68** | -8.9% (in noise) | 0.00% |
| `inbox_list` | 40 | 4.62 | 4.85 | 7.07 | 7.41 | 10.98 / 12.80 | 1.82 | **12.50** | +5.2% (in noise) | 0.00% |
| `tickets_mine` | 40 | 10.31 | **6.99** | 19.38 | **11.31** | 25.15 / 26.07 | 0.92 | **16.70** | **-34.8%** (`14.16` in iter-13) | 0.00% |
| `tickets_recent` | 40 | 14.85 | **12.57** | 18.97 | **17.85** | 23.10 / 24.01 | 0.91 | **21.44** | **-9.0%** | 0.00% |
| `projects_get` | 60 | 2.60 | 2.58 | 3.72 | 4.04 | 9.87 / 10.42 | 0.55 | **10.29** | +1.4% (in noise) | 0.00% |
| `tickets_sections` | 40 | 29.97 | **11.01** | 44.18 | **17.05** | 47.96 / 50.48 | 2.51 | **20.67** | **-58.0%** | 0.00% |
| `tickets_sprint_sections` | 30 | 31.29 | **14.05** | 53.46 | **21.06** | 63.30 / 57.72 | 5.58 | **26.84** | **-55.7%** | 0.00% |
| `tickets_text_search` | 20 | 10.53 | **6.81** | 22.91 | **13.07** | 42.93 / 32.77 | 10.16 | **18.29** | **-51.7%** | 0.00% |
| `tickets_get` | 50 | 2.98 | 2.93 | 5.78 | **3.90** | 10.54 / 11.11 | 0.57 | **6.83** | **-36.9%** (`5.54` in iter-13) | 0.00% |
| `tickets_content` | 20 | 12.93 | **10.51** | 23.87 | **17.35** | 28.98 / 33.70 | 4.71 | **24.43** | **-22.0%** (`21.68` in iter-13) | 0.00% |
| `tickets_activity` | 50 | 2.25 | 2.08 | 3.51 | **2.80** | 6.61 / 5.96 | 0.65 | **4.24** | **-32.6%** | 0.00% |
| **`ALL_COMBINED`** | **100** | **10.41** | **5.75** | **65.77** | **19.29** | **76.31 / 196.06** | — | **25.55** | **-66.5% to -87.0%** | **0.00%** |

> Note on host variance: An earlier confirmation run (`final`) hit a transient OS load spike (`load average: 3.08`) during `ALL_COMBINED` (314ms), while `iter-9`, `iter-10`, `iter-12`, `iter-13`, and `final-2` all recorded `ALL_COMBINED` p99 in the 25.55–28.31ms range (p95 19.29–20.55ms).

---

## Kept Fixes (Predicted vs Actual)

| Iter | Change | Files | Predicted p99 | Actual p99 (Prev → After) |
|---:|---|---|---|---|
| **1b** | Replace 7 correlated subqueries (13 Postgres SubPlans, 3,613 buffer hits, 29.8ms) in `TicketIndex` `entryColumns` with batched set-based hydration (`hydrateEntries`). | `packages/server-core/src/tickets/TicketIndex.ts` | `tickets_sections` 49→20ms, `tickets_sprint_sections` 60→26ms, `tickets_mine` 26→16ms | `tickets_sections`: 49.2→**22.34ms (-54.6%)**; `tickets_sprint_sections`: 60.5→**27.50ms (-54.6%)**; `tickets_mine`: 25.6→**17.28ms (-32.5%)**; `ALL_COMBINED`: 76–196→**34.69ms** |
| **2** | Replace full-file line splitting in `rawTextFilter` (`foundInVisibleLines`) with inline-markup regex jump + zero-alloc ASCII subsequence check, and add a fast single-line YAML frontmatter extractor (`tryParseTicketTextFast`) with exact fallback to `parseMarkdownFile`. | `packages/server-core/src/tickets/ticketTextSearch.ts`, `packages/server-core/src/tickets/TicketQueries.ts` | `tickets_text_search` 44.8→30–35ms | `tickets_text_search`: 44.76→**34.74ms (-22.4%)** (p50 10.20→8.50ms); `ALL_COMBINED`: 34.69→**29.87ms (-13.9%)** |
| **5b** | Lazy comment-region parsing in `matchTicketText`: evaluate `description` first and skip `parseCommentsRegion(region)` (YAML + 4-way Effect Schema decode across ~500 comments, 30–52ms on broad terms like `latency`) whenever all query words match in title/description and a description line achieves `maxPossibleWeight` (`words.length * 4 + linkWordCount`), which no comment line can beat. | `packages/server-core/src/tickets/ticketTextSearch.ts` | `tickets_text_search` 34.7→14–19ms | `tickets_text_search`: 34.74→**21.34ms (-38.6%)** (exceeded 10.16ms noise floor) |
| **8** | Add narrow `TicketIndex.detailMeta` (fetching only `{ id, title, status, type, branchDeletedAt, subTicketCount, subTicketDoneCount }`) to replace the two redundant full `TicketIndex.list` / `hydrateEntries` batches in `TicketQueries.detailReader` and make `indexed` lazy in `prepareContent` (only runs when `"Summary"` is requested). | `packages/server-core/src/tickets/TicketIndex.ts`, `TicketQueries.ts`, `ticketPresentation.ts`, test fakes | `tickets_get` 11.2→6–8ms, `tickets_content` 30.0→16–19ms | `tickets_get`: 11.20→**8.92ms (-20.4%)** (p50 4.53→3.26ms); `tickets_content`: 29.96→**21.82ms (-27.2%)** (p50 12.80→10.34ms) |
| **9** | Replace `sql.batch([...])` with parallel prepared statements (`Effect.all(..., { concurrency: "unbounded" })`) in `TicketIndex.hydrateEntries` and `TicketIndex.detailMeta`. Inspecting `@effect/sql-pg` (`PgConnection.ts`) showed `sql.batch` sends unnamed statements that bypass the prepared statement cache, causing ~5.25ms of Postgres Parse+Plan overhead per request vs 0.89ms total execution. | `packages/server-core/src/tickets/TicketIndex.ts` | `ALL_COMBINED` 31.4→24–27ms, broad drop across ticket lists | `ALL_COMBINED`: 31.39→**25.88ms (-17.6%)** (p95 24.36→19.44ms); `tickets_sprint_sections`: 29.33→**24.72ms (-15.7%)**; `tickets_recent`: 23.08→**20.76ms (-10.1%)**; `tickets_mine`: 18.04→**16.70ms (-7.4%)** |
| **13** | Run `gitViewsFor(visible)` in parallel with ticket queries in `TicketQueries.mine` and `TicketQueries.recent`, and replace `inArray` with `= any($1::uuid[])` in `ProjectDetails.githubIntegrationsByProject` so all project-count arities share one prepared statement. | `packages/server-core/src/tickets/TicketQueries.ts`, `packages/server-core/src/projects/ProjectDetails.ts` | `tickets_mine` 16.7→13–14.5ms, `tickets_get` tail tighter | `tickets_mine`: 16.70→**14.16ms (-15.2%)** (p95 11.76→9.95ms); `tickets_get`: 8.57→**5.54ms (-35.4%)**; `tickets_sections`: 21.24→**19.31ms (-9.1%)**; `projects_get`: 10.32→**9.74ms (-5.6%)** |

---

## Reverted Experiments (What Failed and Why)

| Iter | Experiment | Result | Why It Failed |
|---:|---|---|---|
| **1a** | Single 5-CTE hydration query replacing correlated subqueries in `TicketIndex`. | `tickets_get` p50 regressed 3.0→6.8ms. | Complex 5-CTE SQL incurred 4.18ms Postgres planning time per cold session, outweighing execution savings on single-row lookups. Replaced by simple per-table queries (Iter 1b → Iter 9). |
| **3** | `fs.stat`-validated in-process `FileCache` for ticket markdown files in `Markdown.ts`. | `tickets_text_search` p50 regressed 8.50→9.15ms; `ALL_COMBINED` p99 regressed 29.87→32.66ms. | 368 `fs.stat` calls through Effect `FileSystem` plus LRU churn cost more than reading hot files from the OS page cache. |
| **4** | Disable default Effect HTTP request logger (`HttpRouter.serve(RouteLive, { disableLogger: true })`). | `ALL_COMBINED` p99 29.87→34.80ms (no gain). | Under Bun with piped stdout, async logger overhead was within noise and not on the p99 critical path. |
| **5a & 11** | Replace `Effect.forEach` + `BunFileSystem.readFileString` in `Markdown.scanTicketFiles` with a 64-worker `node:fs/promises.readFile` pool. | Iter 5a: p99 34.74→30.76ms (< noise floor). Iter 11 (after Iter 5b): p50 6.75→5.50ms, p99 flat (16.55→16.37ms), `ALL_COMBINED` p99 regressed **25.88→113.46ms**. | In 5a, `parseCommentsRegion` (30–52ms) dominated p99. In 11, firing 64 raw `node:fs/promises` reads starved Bun's I/O worker pool and event loop during 100 rps mixed load. |
| **6** | Eliminate Round 2 in `TicketIndex.querySections` by selecting all 26 `ticket_index` columns directly inside the `ranked` `WindowAgg` subquery. | `ALL_COMBINED` p99 regressed 29.98→36.38ms; p50 barely moved. | Carrying 26 wide columns through `Sort` + `WindowAgg` expanded sort tuple width ~7× (25 KB → 180 KB per query), hurting Postgres memory bandwidth under concurrency. |
| **7** | Rewrite `TicketIndex.touchedBy` into a single set-based CTE without the `floor` timestamp pruning step. | Single-req dropped 21→10ms, but under 40 rps `k6` load `tickets_recent` regressed p50 12.41→14.48ms and p99 22.70→26.11ms (`ALL_COMBINED` 29.98→33.35ms). | Removing `floor` forced a full `Seq Scan on ticket_activity` (2,199 rows + JSONB filters + `DISTINCT ON` sorts) on every request for both `perf-pm` and `perf-dev`, saturating Postgres CPU at 40 rps. |
| **10** | Remove the partial Wave-1 `prepare` barrier in `apps/backend/src/tickets/contentBundle.ts`. | `tickets_content` p99 moved only 21.70→21.05ms (< 4.72ms noise floor); p50 rose 10.07→10.78ms. | All kinds share CPU-bound YAML parsing of the 8 ticket markdown files on the single JS thread, so overlapping waves did not reduce wall time. |
| **12** | Keep `ranked` narrow (46 bytes) in `TicketIndex.querySections` and `INNER JOIN ticket_index` in the same SQL query. | `tickets_sections` p99 dropped 21.24→18.02ms, but `tickets_sections` p50 (+0.28ms), `tickets_sprint_sections` p50 (+0.70ms), and `ALL_COMBINED` p99 (25.88→28.31ms) regressed. | `EXPLAIN ANALYZE` showed Postgres chose a second full `Seq Scan on ticket_index` + 115 KB `Hash Join` + wide 68 KB sort instead of the original narrow PK index lookups for only the winning IDs. |
| **14** | Raise `PgLive` pool to `minConnections: 8` (prod), `maxConnections: 24`, `preparedStatementCacheSize: 500`. | `tickets_sections` 19.31→22.37ms, `tickets_sprint_sections` 24.84→28.93ms, `ALL_COMBINED` 26.80→29.69ms. | Pre-opening 8 connections diluted PostgreSQL's per-session prepared statement cache across 4× as many sessions during ramp-up. |

---

## Remaining Hot-Path Breakdown (After Optimizations)

Where the remaining milliseconds go in `final-2`:

- **`tickets_sprint_sections` (26.8ms p99 / 14.1ms p50, 136 KB JSON)** and **`tickets_sections` (20.7ms p99 / 11.0ms p50, 113 KB JSON)**:
  - ~3.5–5ms: Effect Schema response encoding + JSON serialization of 150–250 full `Ticket` payloads (113–136 KB).
  - ~4–5ms: `TicketIndex.querySections` (`pages` + `counts` + PK fetch + `hydrateEntries`).
  - ~1.5–3.5ms: `Access.project` + `BetterAuth` session verification + `GroupDocs.read` (for `sprint_sections`).
- **`tickets_content` (24.4ms p99 / 10.5ms p50, 87 KB JSON)**:
  - ~4–5ms: reading and YAML-parsing 8 ticket markdown files (`Markdown.readTicketParts`).
  - ~3–4ms: `TicketIndex.query` (`Children`) + `Comments`/`Activity`/`Subscribers` loaders.
- **`tickets_recent` (21.4ms p99 / 12.6ms p50)**:
  - ~9–11ms: `TicketIndex.touchedBy` (`floor` + `touched` correlated SubPlans on `ticket_activity` and `comment_index`).
- **`tickets_text_search` (18.3ms p99 / 6.8ms p50)**:
  - ~4.7ms: `Markdown.scanTicketFiles` reading ~368 `.md` files from disk on every search request.

---

## Ranked Structural Changes Awaiting Approval

None of the items below were applied because they require database migrations, new infrastructure, or architectural changes outside pure code optimization. Ranked by expected p99 impact:

1. **PostgreSQL full-text search index table (migration + background/upsert indexer)**
   - **What**: Store pre-extracted searchable text (`title`, visible `description` lines, comment text + `tsvector` with a GIN index, plus `pg_trgm` for prefix/substring) in Postgres, updated on ticket/comment writes and reconciled by `TicketIndexRepairs`.
   - **Expected p99 gain**: `tickets_text_search` **18.3ms → ~3–5ms (-75%)**; removes all 368-file disk scans from the request path and eliminates disk-scan GC jitter during `ALL_COMBINED`.
2. **Covering & partial indexes on `ticket_index`, `ticket_relation_index`, and `ticket_activity` (migration)**
   - **What**:
     - Partial covering index on `ticket_index (project_id, status, (rank collate "C"), ticket_id) WHERE archived_at IS NULL` so `querySections` `ranked` becomes an Index-Only Scan with zero sort.
     - Composite index on `ticket_relation_index (project_id, to_ticket_id, kind) INCLUDE (from_ticket_id)` alongside `(project_id, from_ticket_id, kind) INCLUDE (to_ticket_id)` so `hydrateEntries` `relationsQuery` avoids scanning `ticket_relation_index`.
     - Partial index on `ticket_activity (project_id, ticket_id, occurred_at DESC, seq DESC) WHERE (change->>'kind') IN ('assignees_changed', 'status_changed')`.
   - **Expected p99 gain**: `tickets_sections` **20.7ms → ~13–15ms (-30%)**, `tickets_sprint_sections` **26.8ms → ~18–20ms (-28%)**, `tickets_recent` **21.4ms → ~12–15ms (-35%)**.
3. **Precomputed per-user recent-activity projection (`ticket_user_activity` table, migration)**
   - **What**: Maintain `(organization_id, project_id, ticket_id, user_id, last_activity_at, kind, actor, metadata)` updated on ticket create, assign, status change, and comment create.
   - **Expected p99 gain**: `tickets_recent` **21.4ms → ~4–6ms (-75%)** — turns `touchedBy` into a single `INDEX ONLY` top-20 lookup.
4. **Shared cache (Valkey/Redis) or in-process cache invalidated via `pg_notify` for low-churn metadata**
   - **What**: Cache `Access.project` / `Access.org` / `Access.projectsInOrg` (keyed per user + org/project), `ProjectDetails.githubIntegrationsByProject`, and `FinishedStatuses`, invalidated on membership, integration, or status writes via Postgres `LISTEN`/`NOTIFY` (or Valkey pub/sub across replicas).
   - **Expected p99 gain**: **-2 to -4ms** across every authenticated endpoint (`projects_get` 10.3→~6ms, `tickets_get` 6.8→~4ms, `pins_list` 12.7→~9ms, `ALL_COMBINED` 25.6→~19ms).
5. **HTTP/2 or HTTP/3 + TLS 1.3 with session resumption + edge Brotli/Gzip compression (Caddy / reverse proxy)**
   - **What**: Enable Brotli (`br`, level 4) for responses >1 KB and HTTP/2+3 at the Caddy edge (note: `Bun.serve` does not auto-compress HTTP responses; `tickets_sections` is 113 KB and `tickets_sprint_sections` is 136 KB raw JSON, compressing ~10× to ~12 KB over WAN).
   - **Expected p99 gain**: Neutral on localhost, **-40 to -120ms** over real client WAN links for section/content responses.
6. **API + Postgres co-location in one region, read replicas, load shedding & spare capacity**
   - **What**: Keep API instances in the same AZ as primary Postgres (<0.3ms RTT); route heavy read-only list/search endpoints to a read replica if write load grows; add concurrency/queue-depth load shedding on expensive endpoints (`tickets_text_search`, `tickets_content`) with spare replica headroom for spikes.
   - **Expected p99 gain**: Prevents multi-hundred-millisecond tail spikes during traffic bursts or bulk imports/rebuilds.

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
   - Opening a project currently issues separate calls for `projects/:slug`, `tickets/sections`, `pins`, and `me`. Offering a single `?expand=` or bootstrap endpoint eliminates repeated auth + `Access.project` checks and HTTP round-trips on cold page load.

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
