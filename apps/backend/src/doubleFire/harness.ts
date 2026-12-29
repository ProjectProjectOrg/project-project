// @effect-diagnostics-next-line nodeBuiltinImport:off
import { createHash, randomUUID } from "node:crypto"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { join } from "node:path"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { setTimeout as sleep } from "node:timers/promises"

import { encodeState } from "@pp/integration-github/FakeGitHub"
import { makeSignature } from "better-auth/crypto"
import * as Effect from "effect/Effect"
import { HttpRouter, HttpServer } from "effect/http"
import * as Layer from "effect/Layer"
import * as ManagedRuntime from "effect/ManagedRuntime"
import * as Predicate from "effect/Predicate"
import { Pool } from "pg"
import { vi } from "vitest"

import { jiraFixtureLayers } from "../../scripts/jira-browser-harness"
import { createJiraBrowserFixture } from "../jira/BrowserFixtures"
import { startOutbound } from "./outbound"

const secret = "isolated-effect-v4-oauth-compatibility-test-secret"

export type Json =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<Json>
  | Readonly<{ [key: string]: Json }>

export type Call = Readonly<{
  method: string
  path: string
  body?: Json | FormData | Uint8Array<ArrayBuffer>
  as?: string
  headers?: Readonly<Record<string, string>>
}>

export type Reply = Readonly<{
  status: number
  text: string
  location: string | null
}>

type TableName = Readonly<{ name: string }>
type TableRow = Readonly<{ name: string; row: string }>

const settled = async <A>(
  read: () => Promise<A>,
  same: (value: A) => string,
  idle: () => Promise<boolean>
) => {
  let previous = same(await read())
  for (let round = 0; round < 200; round++) {
    await sleep(40)
    const wasIdle = await idle()
    const value = await read()
    const key = same(value)
    if (wasIdle && key === previous) return value
    previous = key
  }
  throw new Error("State did not settle after 200 rounds")
}

export const boot = async (databaseUrl: string) => {
  const url = new URL(databaseUrl)
  if (
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !url.pathname.startsWith("/projectproject_effect_v4_")
  )
    throw new Error("Double-fire tests require an isolated local database")
  const projectsDir = await mkdtemp(join(tmpdir(), "pp-double-fire-"))
  const gitHubState = join(projectsDir, "github.json")
  const outbound = await startOutbound(gitHubState)
  const files = join(projectsDir, "content")
  for (const [key, value] of Object.entries({
    DATABASE_URL: databaseUrl,
    PROJECTS_DIR: files,
    BETTER_AUTH_URL: "http://localhost:3000",
    BETTER_AUTH_SECRET: secret,
    USER_SECRET_ENCRYPTION_KEY: createHash("sha256")
      .update("double-fire")
      .digest("base64"),
    INSTANCE_ADMINS: "admin@example.test",
    NODE_ENV: "test",
    ...outbound.env
  }))
    vi.stubEnv(key, value)

  const { makeRouteLive } = await import("../main")
  const { BackendInfrastructureLive, makeBackendHttpServicesLive } =
    await import("../runtime")
  const jira = await Effect.runPromise(createJiraBrowserFixture("happy_path"))
  const httpServices = makeBackendHttpServicesLive(...jiraFixtureLayers(jira))
  const services = httpServices.pipe(
    Layer.provideMerge(BackendInfrastructureLive)
  )
  const memoMap = Layer.makeMemoMapUnsafe()
  const runtime = ManagedRuntime.make(services, { memoMap })
  const web = HttpRouter.toWebHandler(
    makeRouteLive(httpServices).pipe(
      Layer.provide(services),
      Layer.provideMerge(HttpServer.layerServices)
    ),
    { memoMap, disableLogger: true }
  )
  const context = await runtime.context()
  outbound.serveSelf((request) => web.handler(request, context))
  const pool = new Pool({ connectionString: databaseUrl, max: 4 })

  await pool.query(
    "insert into organization (id,name,slug,created_at) values ('intake','Intake','intake',now())"
  )
  await pool.query(
    `insert into "user" (id,name,email,email_verified) values ('intake','Intake','intake@example.test',true)`
  )
  await pool.query(
    "insert into member (id,organization_id,user_id,role,created_at) values ('intake','intake','intake','owner',now())"
  )

  const send = async (call: Call) => {
    const headers = new Headers(call.headers)
    if (call.as !== undefined) headers.set("cookie", await cookieOf(call.as))
    const raw =
      call.body instanceof FormData || call.body instanceof Uint8Array
        ? call.body
        : call.body === undefined
          ? undefined
          : JSON.stringify(call.body)
    if (Predicate.isString(raw) && !headers.has("content-type"))
      headers.set("content-type", "application/json")
    return dispatch(
      new Request(`http://localhost:3000${call.path}`, {
        method: call.method,
        headers,
        body: raw,
        redirect: "manual"
      })
    )
  }

  const dispatch = async (request: Request) => {
    const response = await web.handler(request, context)
    return {
      status: response.status,
      text: await response.text(),
      location: response.headers.get("location")
    } satisfies Reply
  }

  const cookies = new Map<string, string>()
  const cookieOf = async (userId: string) => {
    const known = cookies.get(userId)
    if (known) return known
    const token = randomUUID()
    await pool.query(
      "insert into session (id,token,user_id,expires_at,created_at,updated_at) values ($1,$1,$2,now()+interval '7 days',now(),now())",
      [token, userId]
    )
    const cookie = `better-auth.session_token=${encodeURIComponent(`${token}.${await makeSignature(token, secret)}`)}`
    cookies.set(userId, cookie)
    return cookie
  }

  const tables = (
    await pool.query<TableName>(
      `select format('%I.%I', table_schema, table_name) as name from information_schema.tables
       where table_schema not in ('pg_catalog','information_schema','drizzle') and table_type='BASE TABLE'
       and table_name !~ '^cluster_' order by 1`
    )
  ).rows.map(({ name }) => name)

  const readRows = async () => {
    const { rows } = await pool.query<TableRow>(
      tables
        .map(
          (name) =>
            `select '${name}' as name, to_jsonb(t)::text as row from ${name} t`
        )
        .join(" union all ")
    )
    return rows.map(({ name, row }) => `${name} ${row}`)
  }

  const readFiles = async () => {
    const entries = await readdir(files, {
      recursive: true,
      withFileTypes: true
    }).catch(() => [])
    return Promise.all(
      entries
        .filter((entry) => entry.isFile())
        .map(async (entry) => {
          const path = join(entry.parentPath, entry.name)
          return `${path.slice(files.length)}\n${await readFile(path, "utf8").catch(() => "")}`
        })
    )
  }

  const workflowsIdle = async () => {
    const { rowCount } = await pool.query(
      `select 1 from cluster_messages where not processed
       and (deliver_at is null or deliver_at <= extract(epoch from now()) * 1000) limit 1`
    )
    return rowCount === 0
  }

  const snapshot = () =>
    settled(
      async () => [
        ...(await readRows()),
        ...(await readFiles()),
        ...outbound.effects(),
        await readFile(gitHubState, "utf8").catch(() => "")
      ],
      (lines) => lines.toSorted().join("\n"),
      workflowsIdle
    )

  return {
    pool,
    outbound,
    setGitHubRepo: (owner: string) =>
      writeFile(
        gitHubState,
        encodeState({
          repos: [
            {
              id: "100",
              owner,
              name: "repo",
              defaultBranch: "main",
              branches: ["main", "feat/AL-1-work", "feat/AL-1-more"],
              pullRequests: []
            }
          ]
        })
      ),
    files,
    send,
    cookieOf,
    download: async (path: string, as: string) => {
      const response = await web.handler(
        new Request(`http://localhost:3000${path}`, {
          headers: { cookie: await cookieOf(as) }
        }),
        context
      )
      if (!response.ok) throw new Error(`GET ${path}: ${response.status}`)
      return new Uint8Array(await response.arrayBuffer())
    },
    snapshot,
    run: <A, E>(
      effect: Effect.Effect<
        A,
        E,
        ManagedRuntime.ManagedRuntime.Services<typeof runtime>
      >
    ) => runtime.runPromise(effect),
    dispose: async () => {
      await web.dispose()
      await runtime.dispose()
      await pool.end()
      await outbound.stop()
      vi.unstubAllEnvs()
      await rm(projectsDir, { recursive: true, force: true })
    }
  }
}

export type App = Awaited<ReturnType<typeof boot>>
