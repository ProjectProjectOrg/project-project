# ProjectProject

A markdown-first project management tool built on Effect: organizations, projects, tickets, sprints and epics, with GitHub branch and PR automation, Slack, Everhour, Figma and Jira integrations, an MCP server and the `pp` CLI.

- [`docs/PROJECTPROJECT.md`](docs/PROJECTPROJECT.md) — architecture: workspaces, data model, surfaces, access.
- [`AGENTS.md`](AGENTS.md) — how we work and the code conventions (for people and agents).
- [`DESIGN.md`](DESIGN.md), [`PRODUCT.md`](PRODUCT.md) — the visual system and product direction.
- [`docs/deploy.md`](docs/deploy.md) — deploying, releases, and installing `pp`.
- [`apps/cli/README.md`](apps/cli/README.md) — the `pp` CLI.

## Layout

```
apps/
├── backend/                  # Bun HttpApi server, auth, MCP, tool route
├── frontend/                 # React SPA
└── cli/                      # pp
packages/
├── shared/                   # HttpApi contract, schemas, errors, tool catalog
├── access/                   # Roles and permission policies
├── db/                       # Drizzle schema and migrations
├── server-core/              # Domain services
├── ui/                       # Design-system primitives, theme tokens, gallery
└── integration-*/            # github, slack, everhour, jira
docs/                         # Architecture, deploy, integration guides, specs
```

## Prerequisites

- Node.js 24.15.0 (`.node-version`) — frontend tooling runs on Node; `engines`
  accepts `^22.18.0 || >=24.11.0`.
- [Bun](https://bun.sh) 1.5.0 (`packageManager`) — installs dependencies and
  runs the backend.
- Docker with Compose — provides local Postgres for development. Each
  `bun run test` creates an isolated database on the agent-only Postgres
  server (see `docs/agent-development.md`) and drops it afterwards, so tests
  never touch your development database. The test suite needs no `.env`.

## Getting started

```bash
bun install
```

Install runs `effect-tsgo patch`, which patches TypeScript 7 so the native
editor language service reports Effect diagnostics. Install the recommended
TypeScript native preview extension and select the workspace TypeScript
version when prompted.

```bash
bun run dev           # Postgres, then backend + frontend in parallel
bun run check         # Format, lint, and typecheck
bun run test          # Every test file, in parallel, each worker with its own database
bun run build         # Frontend production build
```

`bun run dev` waits for the Postgres container to report healthy
(`docker compose up --wait`), then runs the frontend (`vite`) and backend
(`bun --watch`) dev scripts in parallel. Postgres stays up after you exit;
stop it with `bun run dev:stop`.

## Agent verification

For isolated worktree verification, run `bun run dev:agent`, then open the printed magic link. Each worktree gets its own database, markdown and PM fixture. See [local agent verification](docs/agent-development.md) for login, persistence and cleanup.

## Tooling

Bun, Turborepo, and the standalone frontend tools split the work:

| Concern                                  | Tool                                             |
| ---------------------------------------- | ------------------------------------------------ |
| Dependencies, workspaces, lockfile       | Bun (`bun.lock`)                                 |
| Backend runtime and watcher              | Bun (`bun --watch src/main.ts`)                  |
| Script running, filtering, caching       | Turborepo                                        |
| Dev server and production build          | Vite                                             |
| Tests                                    | `bun test` (pinned Bun canary)                   |
| Lint and format                          | `bun lint` and `bun fmt` (pinned Bun canary)     |
| Typecheck                                | TypeScript 7 patched with `@effect/tsgo`         |

`turbo.json` owns the task graph and cache policy. `bunfig.toml` and
`tools/test/preload.ts` own test discovery and setup; `scripts/test-isolated.ts`
creates the per-worker databases and runs `bun test` with `--isolate`,
`--parallel` and `--randomize`. `.oxlintrc.json` and `.oxfmtrc.json` own lint
and format policy. The workspace-only lint rule lives in
`tools/oxlint/plugin-workspace.js`.

The `bun` devDependency pins a canary: `bun lint`, `bun fmt`, the built-in
`"vitest"` module and `@vitest-environment` docblocks exist only there. Test
files import from `"vitest"` and `"@effect/vitest"`; the second is an npm alias
for `@voila.dev/effect-bun-test`, and `bun-types/vitest` types the first.

Run some files with `bun run test <files>` (add `-t "<name>"` to filter).
`bun run lint:fix` and `bun run fmt` apply fixes.

Lint severities: `correctness` is an error, `suspicious` and `perf` warn, and
the React compiler rules (`refs`, `set-state-in-effect`, `immutability`,
`static-components`) warn. Formatting skips generated Drizzle snapshots,
`routeTree.gen.ts`, the vendored Everhour schema, and markdown.

Turborepo runs one `effect-tsgo tsrs --noEmit` per workspace: tsrs, the Rust
port of TypeScript, with the Effect diagnostics configured in
`tsconfig.base.json`. Oxlint's type-aware rules run on tsrs too. The
frontend's typecheck compiles Paraglide messages first, and the Paraglide Vite plugin does the same for dev and build.

Every Effect package is pinned to `4.0.5`. Upgrade them together and rerun
the full suite.

Tests that need a DOM say so with a `// @vitest-environment jsdom` docblock.

CI runs format, lint and migration checks, typecheck, build and four test
shards as parallel jobs. Shards are balanced by the file times main records,
and each shard fails if it didn't run exactly the files assigned to it. The Docker images build on
`node:24.15.0-bookworm-slim` with the Bun binary copied in for installs; the
backend compiles to one executable that runs on plain Alpine.

The setup follows [T3 Code's tooling layout](https://github.com/pingdotgg/t3code),
with Bun retained for this project's runtime and package manager.

## Bootstrapping a fresh instance

ProjectProject is **invite-only**. There is no public "first user creates the
org" flow, and org creation stays gated (`allowUserToCreateOrganization: false`
in `apps/backend/src/auth/config.ts`). A fresh instance is seeded once, then grows
by invitation.

1. **Seed the first org + owner.** Set the `BOOTSTRAP_*` values in `.env` (see
   [`.env.example`](.env.example) — org slug/name and the owner's email, name,
   and optional username), then run the seeding script:

   ```bash
   bun --filter @pp/backend run bootstrap:org
   ```

   It creates the organization, the owner identity, and their `owner`
   membership. The command is repeat-safe: re-running reports the existing
   records instead of creating duplicates. Use the same email the owner will
   sign in with (magic link, Google or Microsoft).

2. **Owner signs in and invites the team.** The owner signs in with the
   configured email, opens org settings → members, and invites teammates by
   email. No email is sent: a magic link appears in the backend log as a
   `[magic-link] email=... url=...` line.

3. **Invited users land from their invite.** Each invitation produces a link
   (`/invite/<invitationId>`, logged by `sendInvitationEmail`). Opening it
   sends a signed-out user through login (with the invite preserved) and then
   drops them on a focused accept screen; accepting sets the invited org active
   and lands them inside it. Signed-in users can also review every pending
   invitation at `/welcome`. Invites match on email, so members sign in with the
   address they were invited under.

For production and Docker specifics (running the seed inside the container,
migrations, reverse proxy) see [`docs/deploy.md`](docs/deploy.md).

## Conventions

- **Effect v4.** Core APIs come from `effect`; HTTP, SQL, and atom modules live under `effect/http`, `effect/http-api`, `effect/sql`, and `effect/reactivity`. See [the migration handoff](docs/history/migrations/effect-v4-handoff.md).
- **The shared package is the contract.** Endpoints declared in `packages/shared/src/api.ts` drive both the backend implementation and the frontend's typed client.
- **Markdown is the source of truth for content.** Postgres holds identity, access, integration state and rebuildable indexes. See [the data model](docs/PROJECTPROJECT.md#data-model).

## Integrations

Setup guides: [Slack](docs/integrations/slack.md), [Figma](docs/integrations/figma.md), [Everhour](packages/integration-everhour/README.md).
