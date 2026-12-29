# Local agent verification

Run these from the worktree root, after `bun install`:

```sh
bun run dev:agent
```

Keep it running while verifying. Startup prints the HTTPS app address and a fresh magic link. Open that link in the browser used for verification; it signs in as `agent@example.test` and lands in the Verification project. For another link:

```sh
bun run dev:login
```

The component gallery is off by default, because its Vite server uses as much memory as the app's. To start it too, for work on `packages/ui`:

```sh
bun run dev:agent:gallery
```

This also prints the gallery's address, a Portless alias next to the app: for `https://pp-<id>.projectproject.localhost:1355` it is `https://pp-<id>-gallery.projectproject.localhost:1355`. If the environment is already running without the gallery, stop it first with `bun run dev:agent:stop`; that keeps its data. Add `--gallery` to another start command to combine them, such as `bun run dev:agent:tailscale --gallery`.

Each worktree gets a stable Portless hostname, a separate database and non-superuser owner, independent authentication/encryption secrets, and markdown under `.agent.local/projects`. The synthetic user is an organization owner and project PM. The fixture contains an epic, tickets in different statuses, an assignment, a tag, a blocking relation and a sprint. It has no attachments and no real integration connections. Normal sessions and access checks apply.

The Verification project is connected to a fake GitHub repository, `agent/verification`, so tickets show git state. The backend swaps in `packages/integration-github/src/FakeGitHub.ts` for the GitHub client whenever `GITHUB_FAKE_STATE` names a state file; the agent runtime points it at `.agent.local/github.json`, and the backend refuses it in production. That file holds the repository's branches and pull requests. The fixture writes one ticket per git state: a branch without a pull request, a draft with pending checks, failing checks, a stack of three, a merged pull request and a closed one. The real sweep links them by the ticket ids in their branch names within a minute of the first start, and status automation runs as it would against GitHub. Edit the file to change what GitHub reports; the next sync picks it up. Creating branches and opening pull requests from the app writes to it too. App installation and sign-in with GitHub are not faked.

Bun and Docker are required. The first start can pull `postgres:16-alpine`. Portless 0.18.0 runs a separate loopback HTTPS proxy on port 1355, with state under `<git-common-dir>/pp-agent/portless`. It does not reuse or stop the normal development proxy. The first start creates a local certificate authority; depending on the OS, trusting it may require a one-time system prompt. If the browser reports an untrusted certificate, run:

```sh
bun run dev:agent:trust
```

Use the printed hostname, including `:1355`, rather than the underlying Vite port. API, authentication, MCP and discovery requests go through that origin to this worktree's backend. `dev:login` must run in the same worktree as the servers. Magic links are credentials: do not commit them, paste them into PRs, or store them in the registry.

## Opening it from another device over Tailscale

On a machine without a browser, start the environment with:

```sh
bun run dev:agent:tailscale
```

Portless then serves the app through `tailscale serve` at the machine's tailnet name, such as `https://<machine>.<tailnet>.ts.net`, with a Tailscale certificate, so any device signed in to the same tailnet opens it in its own browser without a tunnel or a trusted local certificate. Each running worktree takes the next free HTTPS port (443, 8443, 8444, …). That address becomes the app's origin: the printed app address, the magic link and `bun run dev:login` use it, and sign-in works only there, not on the `.localhost` address. The component gallery, when started, stays on its `.localhost` address. It needs the `tailscale` CLI, a connected machine that the current user may run `tailscale serve` on (`tailscale up --operator=$USER`), and HTTPS certificates enabled in the tailnet's DNS settings. It is not public; Funnel is not used. Stopping the environment removes the serve entry. Start without `:tailscale` to go back to the local address.

## Isolation and persistence

All agent environments share the dedicated `projectproject-agent-postgres` container and `projectproject-agent-postgres-data` volume. The server publishes PostgreSQL only on an automatically allocated loopback port. It is separate from the existing development Compose project. Setup and cleanup never stop that project or remove its volumes.

New environment names use the branch name, normalized to lowercase ASCII and truncated to 40 characters, plus an eight-character random suffix. For example, `feat/readable-names` becomes `feat-readable-names-a1b2c3d4`: the hostname is `pp-feat-readable-names-a1b2c3d4.projectproject.localhost`, the database and role are `pp_agent_feat_readable_names_a1b2c3d4`, and the registry resource directory uses the same environment name. The suffix separates worktrees and clones with the same branch label. Names are fixed when the environment is created, so renaming a branch preserves its data and address. Existing environments with hexadecimal IDs retain their names and remain supported. Older helper versions cannot read the new names; update or rebase those worktrees before using their agent commands once named environments exist. Runtime processes receive generated configuration, not the worktree's `.env` or inherited integration credentials. Feedback delivery is disabled. The application role owns its database but has no superuser, role-creation or database-creation privileges. Database ACLs deny other worktree roles access. This prevents accidental application cross-access; it is not a sandbox for an agent with Docker or filesystem access.

Restarting preserves edits and does not reseed. Ctrl-C stops the servers. From another terminal, this also preserves data:

```sh
bun run dev:agent:stop
```

Startup marks the environment incomplete before applying migrations, then records the successfully applied history before starting its single backend/workflow runner. A migration failure or interruption leaves startup blocked for explicit recovery; a later server startup failure retains the new history. Applied migration names and hashes must remain an unchanged prefix of the checkout's history. Divergent or older history, changed fixture versions, and incomplete initial setup block startup. Rebuild explicitly; there is no automatic destructive reset. Bump `fixtureVersion` in `apps/backend/scripts/agent/fixture.ts` when changes require rebuilding the paired fixture or markdown format.

## Cleanup

To stop and delete only the current worktree's environment:

```sh
bun run dev:agent:clean
```

This requests a graceful server shutdown, verifies database/role/storage ownership, then removes the database, role, `.agent.local` directory and generated secrets. It removes the registry entry last. Active unknown connections, redirected storage paths, changed server identity and uncertain ownership cause cleanup to stop and preserve resources. It never force-drops a database or kills an arbitrary PID.

After worktrees have been removed, list orphaned environments:

```sh
bun run dev:agent:prune
```

Review the list, then explicitly authorize deletion:

```sh
bun run dev:agent:prune --yes
```

Only entries whose paths are absent and are no longer registered with Git qualify. Registered, locked or moved worktrees are not automatically discarded; repair their mapping before cleanup. A missing or corrupt registry never authorizes deleting databases by name prefix. The shared agent server, proxy and volume persist after individual environments are removed, so stopping or cleaning one worktree does not interrupt another.

## T3 Code settle hook

The local ProjectProject project in T3 Code has an **Agent environment cleanup** project script with **Run on settle** enabled. Its command is:

```sh
if [ -f .git ] && [ -f apps/backend/scripts/dev-agent.ts ]; then
  bun run dev:agent:clean
fi
```

The workflow is **implement → start and verify → open and link the PR in T3 → merge → automatic thread settlement and cleanup**. T3 settles a thread when its linked PR merges; manually settling the thread also runs the hook. Settling stops the worktree's agent servers and deletes its fixture database, role, markdown and generated secrets. It leaves source changes, the Git worktree, shared agent Postgres and the shared proxy in place. Saved fixture edits are discarded when the thread is settled. A merge is covered when the PR is linked to the thread in T3. An unlinked GitHub PR cannot trigger this settle hook.

The hook skips the primary checkout and older worktrees without the helper. Cleanup succeeds harmlessly when the current worktree has no registered environment, including when cleanup already ran. Ownership or shutdown failures still fail and preserve resources; inspect the script output and follow the recovery steps below before retrying.

T3 project scripts are local application settings, not Git configuration. Other machines or T3 projects need the same project script configured with **Run on settle** enabled, **Run on worktree create** disabled, and **Stop on settle** disabled. Do not settle a thread whose verification data you want to retain.

## Registry and interrupted operations

Find the registry directory with:

```sh
git rev-parse --path-format=absolute --git-common-dir
```

Append `/pp-agent`. `registry.json` contains IDs, canonical worktree paths, lifecycle states, server identity, fixture versions and migration fingerprints. Per-environment subdirectories hold private `secrets.json` and a temporary `running.json`. No credentials are stored in the registry itself. Worktree storage has an `owner.json` marker. Keep this metadata local.

A shared `registry.lock` serializes setup, migration and cleanup until an environment is ready; running backends do not hold it. Atomic replacement protects registry writes. After a caught failure, the lock is released. Abrupt termination can leave a lock or server marker. Commands wait up to 60 seconds for the lock and then refuse to guess whether it is stale.

`running.json` records the server's PID, its Portless launcher and each backend, frontend and (when started) gallery process, each with its start time and command. Start, stop, login and cleanup clear the marker automatically when every recorded process on this host has exited; a PID reused by another process counts as exited. When the server is still running they say so and print its URL. When it exited but some of its processes survive, they list those PIDs and stop. Markers from another host, and older markers without child records, are never cleared automatically; the error prints the recovery steps.

Shutdown stops all servers in parallel and force-kills any still running after 2.5 seconds, so it finishes inside Portless's 10-second force-kill window and T3's 5-second one. The server keeps its signal handlers until the marker is gone, so a second Ctrl-C cannot interrupt cleanup. Portless runs the server in its own process group; if the launcher is force-killed, the server notices within a second and shuts down instead of running on as an orphan.

For any other recovery, inspect the recorded host, PID and process start/command identity. Stop any remaining servers belonging to that environment. Remove a stale lock only after establishing that its owner has exited, then retry explicit cleanup. Never remove another host's lock or infer ownership solely from a PID, an age or a database prefix. An interrupted provision with missing ownership markers requires manual inspection; cleanup intentionally refuses to adopt it.

Run the focused lifecycle tests with `bun run test apps/backend/scripts/agent`. The migration regressions use temporary databases on the dedicated agent-only Postgres server, starting it if needed; they remove their own databases and files afterward. The full suite includes them.
