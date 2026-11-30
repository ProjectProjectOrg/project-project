import { randomBytes } from "node:crypto"
import { mkdir, open, readFile, realpath, rename, rm } from "node:fs/promises"
import { hostname } from "node:os"
import path from "node:path"

import * as Schema from "effect/Schema"

const Id = Schema.String.check(
  Schema.isPattern(
    /^(?:[a-f0-9]{24}|[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?-[a-f0-9]{8})$/
  )
)
const Migration = Schema.Struct({ name: Schema.String, hash: Schema.String })
export const Environment = Schema.Struct({
  id: Id,
  worktree: Schema.String,
  state: Schema.Literals(["provisioning", "ready", "deleting"]),
  migrations: Schema.Array(Migration),
  fixture: Schema.Number,
  server: Schema.String
})
export type Environment = typeof Environment.Type
const Registry = Schema.Array(Environment)
const Lock = Schema.Struct({
  pid: Schema.Number,
  host: Schema.String,
  token: Schema.String
})
const TrackedProcess = Schema.Struct({
  pid: Schema.Number,
  identity: Schema.String
})
export const Running = Schema.Struct({
  pid: Schema.Number,
  host: Schema.String,
  identity: Schema.String,
  launcher: TrackedProcess,
  // Absent in markers written before child tracking; such markers are never
  // cleared automatically because their children cannot be verified.
  children: Schema.optional(Schema.Array(TrackedProcess))
})
export type Running = typeof Running.Type
export const decodeRunning = Schema.decodeUnknownSync(Running)
export const decodeEnvironment = Schema.decodeUnknownSync(Environment)
const decodeRegistry = Schema.decodeUnknownSync(Registry)
const decodeLock = Schema.decodeUnknownSync(Lock)

export function createEnvironmentId(branch: string) {
  const label =
    branch
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "worktree"
  return `${label}-${randomBytes(4).toString("hex")}`
}

export async function command(args: ReadonlyArray<string>, cwd: string) {
  const child = Bun.spawn([...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited
  ])
  if (code !== 0) throw new Error(`${args[0]} failed: ${stderr.trim()}`)
  return stdout.trim()
}

export async function location() {
  const root = await realpath(
    await command(["git", "rev-parse", "--show-toplevel"], process.cwd())
  )
  const common = await command(
    ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
    root
  )
  return { root, directory: path.join(common, "pp-agent") }
}

export async function readJson<A>(file: string, decode: (input: unknown) => A) {
  return decode(JSON.parse(await readFile(file, "utf8")))
}

export async function writeJson(file: string, value: object) {
  const temporary = `${file}.${crypto.randomUUID()}.tmp`
  await Bun.write(temporary, `${JSON.stringify(value, null, 2)}\n`, {
    mode: 0o600
  })
  await rename(temporary, file)
}

export async function exists(file: string) {
  try {
    await readFile(file)
    return true
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return false
    throw error
  }
}

export async function processIdentity(pid: number) {
  try {
    return await command(
      ["ps", "-p", String(pid), "-o", "lstart=", "-o", "command="],
      process.cwd()
    )
  } catch {
    return null
  }
}

export type OwnerState =
  | { readonly kind: "running" }
  | { readonly kind: "other-host" }
  /** The owner, its launcher and every recorded child have exited. */
  | { readonly kind: "stale" }
  /** The owner exited but processes it started are still alive. */
  | {
      readonly kind: "leftovers"
      readonly processes: ReadonlyArray<{ pid: number; identity: string }>
    }
  /** The owner exited, but an older marker did not record its children. */
  | { readonly kind: "unverified" }

/**
 * Classifies a `running.json` owner. A process counts as alive only when its
 * PID still has the recorded start time and command, so a reused PID reads as
 * exited.
 */
async function alive(tracked: { pid: number; identity: string }) {
  return (await processIdentity(tracked.pid)) === tracked.identity
}

export async function ownerState(owner: Running) {
  if (owner.host !== hostname())
    return { kind: "other-host" } satisfies OwnerState
  if (await alive(owner)) return { kind: "running" } satisfies OwnerState
  const tracked = [owner.launcher, ...(owner.children ?? [])]
  const states = await Promise.all(tracked.map(alive))
  const processes = tracked.filter((_, index) => states[index])
  if (processes.length > 0)
    return { kind: "leftovers", processes } satisfies OwnerState
  return owner.children
    ? ({ kind: "stale" } satisfies OwnerState)
    : ({ kind: "unverified" } satisfies OwnerState)
}

export class AgentRegistry {
  readonly directory: string
  constructor(directory: string) {
    this.directory = directory
  }
  resources(environment: Environment) {
    return path.join(this.directory, environment.id)
  }
  async read() {
    const file = path.join(this.directory, "registry.json")
    return (await exists(file)) ? await readJson(file, decodeRegistry) : []
  }
  async save(environments: typeof Registry.Type) {
    await writeJson(path.join(this.directory, "registry.json"), environments)
  }
  async exclusive<A>(run: () => Promise<A>) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const file = path.join(this.directory, "registry.lock")
    const owner = {
      pid: process.pid,
      host: hostname(),
      token: crypto.randomUUID()
    }
    const deadline = Date.now() + 60_000
    for (;;) {
      try {
        const handle = await open(file, "wx", 0o600)
        try {
          await handle.writeFile(JSON.stringify(owner))
        } finally {
          await handle.close()
        }
        break
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !("code" in error) ||
          error.code !== "EEXIST"
        )
          throw error
        if (Date.now() > deadline)
          throw new Error(
            `Registry is locked. Inspect ${file}; never delete a live owner's lock`,
            { cause: error }
          )
        await Bun.sleep(250)
      }
    }
    try {
      return await run()
    } finally {
      const current = await readJson(file, decodeLock)
      if (current.token === owner.token) await rm(file)
    }
  }
}
