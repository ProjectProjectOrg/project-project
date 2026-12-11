# T3 Code integration

Owns a member's connection to their own T3 Code: signing in to its MCP
endpoint over OAuth, keeping the access token, and calling its MCP tools.
Starting tickets in T3 Code builds on this (see PP-407).

**Signing in.** The member pastes the MCP URL T3 Code shows under Settings →
Sharing & access (its T3 Connect address plus `/mcp`). `Connections.beginConnect`
discovers the OAuth server from it (RFC 9728, then RFC 8414), registers
ProjectProject as a public client (T3 Code's client ids are signed and
stateless) and returns T3 Code's approval URL with a PKCE challenge. The pending
sign-in (hashed state, verifier, discovered metadata) lives in
`user_t3code_oauth_state` for ten minutes. The backend's callback route calls
`completeConnect`, which checks the state and the `iss` parameter (RFC 9207),
exchanges the code, reads `t3_environment_read` to name the environment and
prove the token works, and stores the token sealed in `user_t3code_integration`.
A reconnect revokes the previous token; disconnecting revokes and deletes it.

**Lifetime.** T3 Code issues a fixed 30-day token and no refresh token, so a
connection needs reconnecting when it expires; a token T3 Code refuses earlier is
marked `reconnect_required` as revoked. Renewal for MCP clients is being asked
upstream: https://github.com/pingdotgg/t3code/discussions/31474.

**MCP calls.** `McpClient.callTool` uses Effect's `RpcClient` with `McpSchema`
over T3 Code's stateless protocol (`2026-07-28`): one JSON-RPC request per call,
no session, with the `mcp-method` and `mcp-name` routing headers and the
client's identity in `_meta`. OAuth discovery, registration and the code
exchange use the MCP SDK's standalone functions.

**Addresses.** The server fetches a URL a member typed, so every request, including
endpoints read from discovery metadata, passes `T3CodeHost.isPublicUrl` and
must be https; redirects are not followed. `T3CODE_ALLOW_LOCAL_ADDRESSES` lets
development reach a T3 Code on loopback over http.

The package depends on `@pp/db`, `@pp/shared`, Effect and the MCP SDK, with no
dependency on `@pp/server-core` or either application. `T3CodeHost` supplies
secret encryption, the address check and the public base URL; the backend
provides it as `T3CodeHostLive`. HTTP handlers, the callback route and settings
UI stay in the applications. Tables and migrations stay in `db`; contracts stay
in `shared`. Tests run against a fake host and a fake MCP server on loopback.

**Launch settings.** `T3CodeLaunchSettings` keeps how a member's tickets start:
a prompt template, a model with its options, a permission mode and whether to
use a new worktree, as columns on `user_settings` (null means the default),
and per ProjectProject project which T3 Code project to start in and on which
machine (`user_t3code_project_link`). The machines are the connected T3 Code
and the environments linked to it (`t3_environment_links`); listing projects,
reading a project's models and starting a thread pass the machine's
`environmentId`, the connected one's own included, so the one token reaches
them all. Projects come live from
`t3_project_list` on each reachable machine, and a linked machine that doesn't
answer is listed as unreachable instead of failing the list. Without a stored
choice, the T3 Code project whose repository (`repositoryIdentity.canonicalKey`)
matches one of the project's GitHub repositories is suggested; when it matches
on several machines the connected machine's wins, and an ambiguous match
suggests nothing. Models come live from `orchestrator_capabilities` on the
machine asked about.
The template syntax, the fields and rendering live in `@pp/shared`
(`t3code/promptTemplate.ts`): ticket values are neutralized so their text can't
invoke skills, mentions or commands in T3 Code, and a member's one-off
instructions pass through as written.

**Starting a ticket.** `T3CodeLauncher.launch` checks the connection (connected,
not expired or revoked, allowed to start threads), picks the T3 Code project
and its machine (the member's choice, else the repository match) and calls
`t3_thread_launch` on that machine with the member's permission mode, their
model when that machine offers it (else T3 Code's default) and, for a worktree,
the ticket's branch, from the remote's default branch (`origin/HEAD`) or the branch the
ticket already has. The caller's `clientRequestId` makes a retry return
the same thread. A thread runs at most at the mode the member approved
ProjectProject for (`orchestrator_capabilities` reports it as `runtimeMode`),
and T3 Code refuses a broader one, so a setting above it is left out and the
thread runs at the approved mode; the settings page shows that limit. Filling the prompt, storing the start (`agent_start`)
and the ticket's activity stay in the backend (`apps/backend/src/agents/AgentStarts.ts`);
ProjectProject only starts the thread and never changes the ticket's status or
assignees. Assigning a ticket to `agent:t3code:<memberId>` starts it the same way:
`AgentAssignees` in `server-core` checks the change and calls the backend
after the write, which launches in the background with a fresh
`clientRequestId` and records a failure as `agent_start_failed`.
