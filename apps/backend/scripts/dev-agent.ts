import { randomBytes } from "node:crypto"
import { lstat, mkdir, realpath, rm, stat } from "node:fs/promises"
import path from "node:path"

import * as Schema from "effect/Schema"

import {
  adminPool,
  checkHistory,
  migrateDatabase,
  migrationHistory,
  provision,
  removeDatabase,
  server,
  verifyOwnership,
  waitForDatabase
} from "./agent/database"
import { fixtureVersion } from "./agent/fixture"
import {
  AgentRegistry,
  Environment,
  decodeRunning,
  decodeEnvironment,
  createEnvironmentId,
  command,
  exists,
  ownerState,
  type Running,
  processIdentity,
  location,
  readJson,
  writeJson
} from "./agent/registry"
import {
  decodeSecrets,
  childEnvironment,
  loginUrl,
  portlessEnvironment,
  prepareFiles,
  runServers,
  seedIdentity
} from "./agent/runtime"

const { root, directory } = await location()
const registry = new AgentRegistry(directory)
const operation = process.argv[2] ?? "start"
const production = process.argv.includes("--prod")
const tailscale = process.argv.includes("--tailscale")
const decodeStorageOwner = Schema.decodeUnknownSync(
  Schema.Struct({ id: Schema.String })
)

async function secretsFor(environment: Environment) {
  return readJson(
    path.join(registry.resources(environment), "secrets.json"),
    decodeSecrets
  )
}

async function findEnvironment() {
  const environment = (await registry.read()).find(
    (entry) => entry.worktree === root
  )
  if (!environment)
    throw new Error(
      "No agent environment for this worktree. Run bun run dev:agent"
    )
  return environment
}

function unverifiedOwnerMessage(
  environment: Environment,
  file: string,
  pid: number
) {
  return [
    `A previous dev:agent server for this worktree (pid ${pid}) exited without cleaning up.`,
    "Its marker does not record every process it started, so it cannot be cleared automatically.",
    "",
    "To recover:",
    `  1. Check nothing from it is still running:  pgrep -fl "${environment.worktree}/node_modules"`,
    "     Stop any leftover backend or Vite processes it lists, but leave",
    "     `portless ... proxy start` running: every agent environment shares it.",
    `  2. Remove the stale marker:                 rm "${file}"`,
    "  3. Start again:                              bun run dev:agent"
  ].join("\n")
}

async function liveOwner(environment: Environment) {
  const resources = registry.resources(environment)
  const file = path.join(resources, "running.json")
  if (!(await exists(file))) return undefined
  const owner = await readJson(file, decodeRunning)
  const state = await ownerState(owner)
  switch (state.kind) {
    case "running":
      return { owner, file }
    case "stale":
      await rm(file, { force: true })
      await rm(path.join(resources, "stop"), { force: true })
      process.stdout.write(
        `Cleared the marker of a dev:agent server (pid ${owner.pid}) that exited without cleaning up\n`
      )
      return undefined
    case "other-host":
      throw new Error(
        `This environment is marked as running on host ${owner.host}. Stop it there, or inspect ${file}`
      )
    case "leftovers":
      throw new Error(
        [
          `A previous dev:agent server for this worktree (pid ${owner.pid}) exited, but processes it started are still running:`,
          ...state.processes.map(
            (process) => `  ${process.pid}  ${process.identity}`
          ),
          "",
          `Stop them with: kill ${state.processes.map((process) => process.pid).join(" ")}`,
          "Then rerun the command; the stale marker is cleared automatically."
        ].join("\n")
      )
  }
  throw new Error(unverifiedOwnerMessage(environment, file, owner.pid))
}

async function alreadyRunning(environment: Environment, owner: Running) {
  const { origin } = await secretsFor(environment)
  return new Error(
    [
      `dev:agent is already running for this worktree (pid ${owner.pid})${origin ? ` at ${origin}` : ""}.`,
      "",
      "Use that server (bun run dev:login prints a new magic link), or stop it first:",
      "  bun run dev:agent:stop"
    ].join("\n")
  )
}

async function stop(environment: Environment) {
  const live = await liveOwner(environment)
  if (!live) return
  const { owner, file } = live
  await Bun.write(path.join(registry.resources(environment), "stop"), "stop\n")
  for (let attempt = 0; attempt < 80; attempt++) {
    if (
      !(await exists(file)) &&
      (await processIdentity(owner.launcher.pid)) !== owner.launcher.identity
    )
      return
    await Bun.sleep(250)
  }
  throw new Error("Server has not stopped; preserving environment")
}

async function clean(environment: Environment) {
  await stop(environment)
  const resources = registry.resources(environment)
  const storage = path.join(environment.worktree, ".agent.local")
  const storageExists = await stat(storage).then(
    () => true,
    (error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT")
        return false
      throw error
    }
  )
  if (storageExists) {
    if (
      (await lstat(storage)).isSymbolicLink() ||
      (await realpath(storage)) !== storage
    )
      throw new Error("Storage path is redirected; refusing cleanup")
    const owner = await readJson(
      path.join(storage, "owner.json"),
      decodeStorageOwner
    )
    if (owner.id !== environment.id)
      throw new Error("Storage ownership does not match")
  }
  await registry.save(
    (await registry.read()).map((entry) =>
      entry.id === environment.id
        ? Object.assign({}, entry, {
            state: "deleting" satisfies Environment["state"]
          })
        : entry
    )
  )
  if (environment.server) {
    const infrastructure = await server(root, false)
    if (environment.server !== infrastructure.id)
      throw new Error("Agent Postgres instance changed; refusing cleanup")
    const pool = adminPool(infrastructure.port)
    try {
      await removeDatabase(pool, environment)
    } finally {
      await pool.end()
    }
  }
  if (storageExists) await rm(storage, { recursive: true })
  await rm(resources, { recursive: true, force: true })
  await registry.save(
    (await registry.read()).filter((entry) => entry.id !== environment.id)
  )
  process.stdout.write(
    `Removed agent environment ${environment.id} (${environment.worktree})\n`
  )
}

async function start() {
  const environment = await registry.exclusive(async () => {
    const entries = await registry.read()
    const existing = entries.find((entry) => entry.worktree === root)
    if (existing) {
      if (existing.state !== "ready")
        throw new Error(
          "Previous setup/cleanup is incomplete. Run bun run dev:agent:clean before retrying"
        )
      const live = await liveOwner(existing)
      if (live) throw await alreadyRunning(existing, live.owner)
      return existing
    }
    const entry = decodeEnvironment({
      id: createEnvironmentId(
        await command(["git", "branch", "--show-current"], root)
      ),
      worktree: root,
      state: "provisioning",
      migrations: [],
      fixture: fixtureVersion,
      server: ""
    })
    await registry.save([...entries, entry])
    await mkdir(registry.resources(entry), { mode: 0o700 })
    await writeJson(path.join(registry.resources(entry), "secrets.json"), {
      password: randomBytes(32).toString("hex"),
      auth: randomBytes(32).toString("hex"),
      encryption: randomBytes(32).toString("base64"),
      origin: ""
    })
    return entry
  })
  // A server that was killed keeps its Tailscale port, so the next one would
  // get a new origin and an empty browser cache. Prune skips live servers.
  await Bun.spawn(
    [process.execPath, "node_modules/portless/dist/cli.js", "prune"],
    {
      cwd: root,
      env: { ...process.env, ...portlessEnvironment(directory) },
      stdout: "inherit",
      stderr: "inherit"
    }
  ).exited
  const name = `pp-${environment.id}.projectproject`
  const child = Bun.spawn(
    [
      process.execPath,
      "node_modules/portless/dist/cli.js",
      name,
      process.execPath,
      "--no-env-file",
      "apps/backend/scripts/dev-agent.ts",
      "serve",
      ...(production ? ["--prod"] : [])
    ],
    {
      cwd: root,
      env: {
        ...childEnvironment(environment, await secretsFor(environment), "0"),
        ...portlessEnvironment(directory),
        PORTLESS_TAILSCALE: tailscale ? "1" : "0"
      },
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit"
    }
  )
  process.exitCode = await child.exited
}

function publicOrigin(environment: Environment) {
  const local = process.env.PORTLESS_URL
  if (
    !local ||
    new URL(local).hostname !==
      `pp-${environment.id}.projectproject.localhost` ||
    new URL(local).protocol !== "https:"
  )
    throw new Error("Expected a local Portless origin")
  const shared = process.env.PORTLESS_TAILSCALE_URL
  if (!shared) return local
  const url = new URL(shared)
  if (url.protocol !== "https:" || !url.hostname.endsWith(".ts.net"))
    throw new Error("Expected a Tailscale HTTPS origin from Portless")
  return url.origin
}

async function serve() {
  let running: Promise<void> | undefined
  await registry.exclusive(async () => {
    let environment = await findEnvironment()
    const origin = publicOrigin(environment)
    const live = await liveOwner(environment)
    if (live) throw await alreadyRunning(environment, live.owner)
    const current = await migrationHistory(root)
    checkHistory(environment.migrations, current)
    if (environment.fixture !== fixtureVersion)
      throw new Error(
        "Fixture version changed. Explicitly clean and rebuild this environment"
      )
    const infrastructure = await server(root, true)
    if (environment.server && environment.server !== infrastructure.id)
      throw new Error("Agent Postgres instance changed; data was preserved")
    environment = { ...environment, server: infrastructure.id }
    await registry.save(
      (await registry.read()).map((entry) =>
        entry.id === environment.id ? environment : entry
      )
    )
    const secrets = { ...(await secretsFor(environment)), origin }
    await writeJson(
      path.join(registry.resources(environment), "secrets.json"),
      secrets
    )
    const env = childEnvironment(environment, secrets, infrastructure.port)
    const pool = adminPool(infrastructure.port)
    const fresh = environment.state === "provisioning"
    try {
      await waitForDatabase(pool)
      if (fresh) {
        await prepareFiles(environment)
        await provision(pool, environment, secrets.password)
      } else {
        await verifyOwnership(pool, environment)
      }
      await registry.save(
        (await registry.read()).map((entry) =>
          entry.id === environment.id
            ? Object.assign({}, entry, {
                state: "provisioning" satisfies Environment["state"]
              })
            : entry
        )
      )
      await migrateDatabase(root, env.DATABASE_URL)
      environment = { ...environment, migrations: current }
      await registry.save(
        (await registry.read()).map((entry) =>
          entry.id === environment.id ? environment : entry
        )
      )
      if (fresh) await seedIdentity(env.DATABASE_URL)
    } finally {
      await pool.end()
    }
    const ready = Promise.withResolvers<void>()
    running = runServers(
      registry,
      environment,
      env,
      fresh,
      production,
      async () => {
        await registry.save(
          (await registry.read()).map((entry) =>
            entry.id === environment.id
              ? Object.assign({}, entry, {
                  state: "ready" satisfies Environment["state"]
                })
              : entry
          )
        )
        ready.resolve()
      }
    )
    await Promise.race([running, ready.promise])
  })
  await running
}

async function main() {
  switch (operation) {
    case "start":
      return start()
    case "serve":
      return serve()
    case "login":
      return registry.exclusive(async () => {
        const environment = await findEnvironment()
        if (environment.state !== "ready")
          throw new Error("Environment is not ready")
        if (!(await liveOwner(environment)))
          throw new Error("Start this worktree with bun run dev:agent first")
        const infrastructure = await server(root, false)
        if (infrastructure.id !== environment.server)
          throw new Error("Agent Postgres instance changed")
        process.stdout.write(
          `${await loginUrl(root, childEnvironment(environment, await secretsFor(environment), infrastructure.port))}\n`
        )
      })
    case "stop":
      return registry.exclusive(async () => stop(await findEnvironment()))
    case "trust": {
      const child = Bun.spawn(
        [process.execPath, "node_modules/portless/dist/cli.js", "trust"],
        {
          cwd: root,
          env: {
            ...process.env,
            PORTLESS_STATE_DIR: path.join(directory, "portless")
          },
          stdin: "inherit",
          stdout: "inherit",
          stderr: "inherit"
        }
      )
      process.exitCode = await child.exited
      return
    }
    case "clean":
      return registry.exclusive(async () => {
        const environment = (await registry.read()).find(
          (entry) => entry.worktree === root
        )
        if (!environment) {
          process.stdout.write(
            "No agent environment for this worktree; nothing to clean\n"
          )
          return
        }
        await clean(environment)
      })
    case "prune":
      return registry.exclusive(async () => {
        const registered = await command(
          ["git", "worktree", "list", "--porcelain", "-z"],
          root
        )
        const worktrees = new Set(
          registered
            .split("\0")
            .filter((field) => field.startsWith("worktree "))
            .map((field) => field.slice(9))
        )
        const candidates = []
        for (const entry of await registry.read()) {
          const present = await stat(entry.worktree).then(
            () => true,
            (error: unknown) => {
              if (
                error instanceof Error &&
                "code" in error &&
                error.code === "ENOENT"
              )
                return false
              throw error
            }
          )
          if (!present && !worktrees.has(entry.worktree)) candidates.push(entry)
        }
        process.stdout.write(
          candidates.length
            ? `${candidates.map((entry) => `${entry.id}  ${entry.worktree}`).join("\n")}\n`
            : "No orphaned agent environments\n"
        )
        if (!process.argv.includes("--yes")) {
          process.stdout.write(
            "Review candidates, then rerun bun run dev:agent:prune --yes to delete them\n"
          )
          return
        }
        for (const entry of candidates) await clean(entry)
      })
    default:
      throw new Error("Use start, stop, login, trust, clean or prune [--yes]")
  }
}

try {
  await main()
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`
  )
  process.exitCode = 1
}
