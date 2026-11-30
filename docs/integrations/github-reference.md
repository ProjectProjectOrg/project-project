# GitHub integration reference

T3 Code is available as a source-only checkout at
`opensrc/repos/github.com/pingdotgg/t3code`.

- Upstream: https://github.com/pingdotgg/t3code
- Reviewed commit: `0d34579d674920cc47fc5c908494f51ed3895204`
- Fetched from the default branch on 2026-09-07.

To recreate the checkout when it is absent:

```sh
git clone --depth 1 https://github.com/pingdotgg/t3code.git opensrc/repos/github.com/pingdotgg/t3code
```

Do not install its dependencies or run its scripts as part of ProjectProject.
`opensrc/` is excluded from Git, Docker build contexts, lint, and formatting.
Workspace discovery is scoped to `packages/*`; package TypeScript projects
include only `src`. `bunfig.toml` keeps `opensrc/` out of test discovery. The supported project test command remains `bun run test`.

## Patterns used

- `apps/server/src/git/GitManager.ts`: repository-aware head matching, preference
  for open PRs, and reuse of an existing PR before creating one.
- `apps/server/src/sourceControl/gitHubPullRequests.ts`: runtime decoding of
  GitHub responses before using their contents.
- `apps/server/src/sourceControl/GitHubCli.ts`: bounded requests and deliberate
  handling of remote failures.

ProjectProject keeps its Octokit REST/GraphQL transport and GitHub App
installation authentication. User-initiated branch and PR creation retains the
existing user-token attribution. No GitHub CLI dependency is introduced.

## Upgrading existing ticket repositories

On startup, the existing ticket index reconciliation first writes the project's
oldest retained repository ID into legacy tickets that have a branch but no
`repo` in their markdown. It then reconciles the derived ticket index. Repository
mismatches count as drift even when timestamps match, so the next startup can
repair an interrupted previous run.

Existing repository values, ticket timestamps and activity stay unchanged. This
runs safely on every startup, with no manual command or migration flag. Backfill
failures are logged per project and do not prevent other projects or index
reconciliation from running. Projects without a connected repository are reported
and left untouched; a new default cannot recover a disconnected repository's
historical identity. Retained broken connections remain eligible for backfill;
disconnected history is excluded. Connecting another repository also preserves
that legacy identity before a new default can take over.

Repository disconnection and App or installation removal also stamp legacy
tickets before removing the current default repository's connection.

Automatic matching applies to a ticket's attached branch in its connected
repository. A PR created directly on GitHub can be discovered without creating
it through ProjectProject. Forks with the same branch name are excluded.

## Branches created outside ProjectProject

Discovery finds pushed branches in the connected repositories. A pushed
branch's `create` webhook runs discovery for its project on the next sweep, so
it appears within about a minute; without webhooks, discovery finds it within
its cadence (below). Apps
registered before the `create` event was added need it enabled in their GitHub
App settings. Local-only branches become discoverable after a push.

An unlinked, active ticket can acquire a branch containing its ID, such as
`feat/PP-123-add-search`. Matching is case-insensitive, so branches created
outside ProjectProject match too (`feat/pp-123-add-search`, `Pp-123/add-search`).
IDs must be separated from surrounding letters and digits, so slashes, dashes,
dots, and brackets all count as boundaries. Only branches carrying a well-formed
ID are fetched for pull-request state, and only when no ticket in the project
has the branch yet: branches already linked belong to refresh. Matching is scoped to the project and
repository; the default branch is excluded. In a project with several connected
repositories every repository is searched, the default one first, and the
ticket then belongs to the repository its branch was found in. Multiple candidate branches,
multiple ticket IDs in one branch, and branches already attached to any ticket
in another connected project require manual attachment. Repository ownership
uses GitHub's stable repository ID across organizations. Broken connections
retain ownership; disconnected connections do not. Manual attachment remains
allowed, including when another ticket already uses the branch.
Because matching ignores case, branches differing only in the case of the ID
count as multiple candidates and are left for manual attachment.
Existing links are never replaced. PR discovery runs for newly linked branches too.

Discovery uses GitHub's name query and scans at most ten pages of 100 branches.
If more pages remain, the scan fails without linking from an incomplete set;
an unseen page could contain another candidate. Previously fetched state can
still be shown as stale.

Explicit unlink writes `branchAutoLinkDisabled: true` into the ticket's markdown.
Refresh respects this flag, and ordinary ticket edits preserve it. Manually
attaching or creating a branch clears the flag. This preference is private document
metadata; it does not require a database migration or public API change.

## Refresh reliability and PR details

Git state reads never wait for GitHub. A ticket's branch, pull request and
stack come from its markdown through the ticket index; each pull request's
title, state, draft flag, base, merge time and checks come from
`github_pull_request`, a Postgres copy of GitHub's data keyed by repository and
number. Webhooks and refreshes both write it: the newest observation wins, and a
webhook, which carries no checks, keeps the stored ones. A pull request without
a stored row shows as pending until a refresh stores it.

Syncing is two jobs:

- **Refresh** reads the branches, stack layers and merge bases of tickets that
  are due, one aliased query per repository, and writes only state those
  tickets own: pull request fields, stack layer states, deleted branches and
  status automation.
- **Discovery** searches a project's repositories for branches and open pull
  requests that name a ticket (above), writes new automatic links and stacks,
  and makes the linked tickets due. It never writes git state itself.

Reading git state never starts either. A sweep does: a cluster `Singleton`
(`GitStateSweep`) that runs once a minute on one runner, refreshes up to 200
due tickets, then runs discovery for up to 25 due projects.

`github_ticket_sync` holds each ticket's next check, priority, last activity
and failure count. Each ticket keeps its own cadence:

- open pull request, or a merge waiting to land: every minute while there was
  activity in the last 30 minutes, otherwise every 5 minutes;
- branch without a pull request, not deleted: every 30 minutes;
- settled (merged and landed, stack layers landed), archived, or no branch: not
  checked until something makes it due.

A ticket with a branch that isn't settled and has no row is due at once, so
losing the table costs one refresh per unsettled ticket. Creating, attaching or
stacking a branch or opening a pull request makes the ticket due now; so do a
`pull_request`, `check_suite` or `status` webhook naming its branch or a stack
layer on it, and discovery linking something to it. Check webhooks never write
a single suite's result: the refresh reads the branch's combined check state.
`sync_git_state` for one ticket refreshes only that ticket and answers from it;
for a whole project it runs discovery and refreshes every unsettled ticket,
joining a sync already running for the project.

`github_project_sync` holds each project's discovery schedule and the status
shown in the app (token, repository and refresh status of the last refresh or
discovery). Discovery runs every hour as a safety net while the project's
installations delivered a webhook in the last 24 hours
(`organization_github_integration.last_webhook_at`), right away after a
`create` webhook or a pull request opened on a branch no ticket has, and
otherwise every 5 minutes after recent activity in the project, else every 30
minutes. Failures back off from one minute, doubling up to 30 minutes, and
never retry before GitHub's rate-limit reset.

### Rate limits

Every GraphQL query asks for `rateLimit { cost remaining limit resetAt }`. Each
response logs its cost per installation and operation (`github graphql cost`,
also on the request span) and stores the installation's remaining budget in
`github_installation_budget`, so it survives a restart and is shared between
instances; a rate-limited response stores an empty budget until the reset.
Background work keeps the last 20% of an installation's hourly budget for
people: the sweep postpones the due tickets and discovery of an installation
at or below it until GitHub's reset, while other installations carry on, and
background discovery stops between pages once a response shows the reserve
reached, without linking from the partial scan. Creating a branch, opening
a pull request and `sync_git_state` are never held back. When a person asks
for GitHub data themselves (`sync_git_state`, attaching or stacking a branch),
the read uses their own GitHub connection while the installation is at its
reserve, and switches to it when the installation is rate-limited; without
a connection, or when their token can't see the repository, it uses the
installation. Background work never uses a person's connection. Due tickets are
refreshed in priority order: people's actions, then webhooks, then active pull
requests, quiet pull requests and branches; discovery runs last.

Project-state reads share a bounded 15-second cache and in-flight requests.
Repository mutations and GitHub App webhooks invalidate the affected cache.
The cache and request cooldowns belong to application-owned Effect layers;
HTTP handlers, webhooks, and MCP share those instances. Separate application
instances have separate state. App JWT requests share an app cooldown;
installation and user tokens have separate scopes. Rate-limit errors retain
their typed reset time through the API, including during a cooldown. Octokit
owns installation-token caching and concurrent token-request deduplication.

Transient failures retain the last successful snapshot when available, otherwise
fall back to the ticket's persisted Git metadata. API responses mark stale data
and rate limits explicitly. Stale snapshots never attach branches or change
ticket status. The frontend refreshes affected ticket caches when branch/PR
metadata changes, alongside the Git badges.

Ticket edits, Git reconciliation, and webhook writes share application-owned
ticket locks, covering the read, markdown write, and index update. Automatic
link checks and branch attachment writes also share repository locks so
concurrent scans cannot claim the same branch. This coordinates writers within
one backend process; external file editors and multiple backend processes do
not participate in those locks. Cached observations cannot overwrite newer
ticket metadata.

The UI retains its original Git badges, aggregate check status, branch
selection, and create/connect controls. Detailed review, conflict, and check
enrichment is deferred together with its UI. Workflow status automation remains
unchanged.
