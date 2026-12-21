import { existsSync } from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"

import { loadManifest, startPerfServer, type PerfManifest } from "./harness"

type ContractCase = Readonly<{
  id: string
  endpoint: string
  method: "GET" | "POST"
  path: string
  body?: unknown
  auth: "pm" | "dev" | "none"
}>

type ContractSnapshotEntry = Readonly<{
  id: string
  endpoint: string
  method: "GET" | "POST"
  path: string
  auth: "pm" | "dev" | "none"
  status: number
  headers: Readonly<Record<string, string | null>>
  body: unknown
}>

const KEY_HEADERS = ["content-type", "cache-control"] as const

type JsonValue =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<JsonValue>
  | Readonly<{ [key: string]: JsonValue }>

const canonicalize = (value: JsonValue) => {
  if (Array.isArray(value)) {
    const out: Array<JsonValue> = value.map((item) => canonicalize(item))
    return out satisfies JsonValue
  }
  if (value !== null && typeof value === "object") {
    const record: Record<string, JsonValue> = {}
    for (const [key, val] of Object.entries(value).toSorted(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0
    )) {
      record[key] = canonicalize(val)
    }
    return record satisfies JsonValue
  }
  return value satisfies JsonValue
}

const buildBasePaths = (manifest: PerfManifest) => {
  const core = manifest.projects.find((p) => p.slug === "core")!
  const web = manifest.projects.find((p) => p.slug === "web")!
  const mobile = manifest.projects.find((p) => p.slug === "mobile")!
  const secret = manifest.projects.find((p) => p.slug === "secret")!

  const sortUpdated = encodeURIComponent(
    JSON.stringify({ key: "updated", dir: "desc" })
  )
  const sortPriority = encodeURIComponent(
    JSON.stringify({ key: "priority", dir: "desc" })
  )
  const fromSections = encodeURIComponent(
    JSON.stringify({
      _tag: "sections",
      grouping: "status",
      query: { sort: { key: "manual", dir: "asc" } }
    })
  )

  return [
    { endpoint: "me", method: "GET" as const, path: "/api/me" },
    {
      endpoint: "projects.list",
      method: "GET" as const,
      path: "/api/orgs/acme/projects"
    },
    {
      endpoint: "pins.list",
      method: "GET" as const,
      path: "/api/orgs/acme/pins"
    },
    {
      endpoint: "inbox.count",
      method: "GET" as const,
      path: "/api/orgs/acme/inbox/count"
    },
    {
      endpoint: "inbox.list",
      method: "GET" as const,
      path: "/api/orgs/acme/inbox/entries"
    },
    {
      endpoint: "inbox.list",
      method: "GET" as const,
      path: "/api/orgs/acme/inbox/entries?state=unread"
    },
    {
      endpoint: "tickets.mine",
      method: "GET" as const,
      path: "/api/orgs/acme/tickets/mine"
    },
    {
      endpoint: "tickets.mine",
      method: "GET" as const,
      path: "/api/orgs/acme/tickets/mine?finished=include"
    },
    {
      endpoint: "tickets.mine",
      method: "GET" as const,
      path: "/api/orgs/acme/tickets/mine?q=postgres"
    },
    {
      endpoint: "tickets.recent",
      method: "GET" as const,
      path: "/api/orgs/acme/tickets/recent"
    },
    {
      endpoint: "projects.get",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/core"
    },
    {
      endpoint: "projects.get",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/web"
    },
    {
      endpoint: "projects.get",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/secret"
    },
    {
      endpoint: "groups.list",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/core/groups"
    },
    {
      endpoint: "groups.list",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/web/groups"
    },
    {
      endpoint: "tickets.sections",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/core/tickets/sections"
    },
    {
      endpoint: "tickets.sections",
      method: "GET" as const,
      path: `/api/orgs/acme/projects/core/tickets/sections?priority=high&sort=${sortUpdated}`
    },
    {
      endpoint: "tickets.sections",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/web/tickets/sections?tags=backend"
    },
    {
      endpoint: "tickets.sections",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/mobile/tickets/sections"
    },
    {
      endpoint: "tickets.sprintSections",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/core/tickets/sprint-sections"
    },
    {
      endpoint: "tickets.sprintSections",
      method: "GET" as const,
      path: `/api/orgs/acme/projects/web/tickets/sprint-sections?sort=${sortPriority}`
    },
    {
      endpoint: "tickets.list",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/core/tickets"
    },
    {
      endpoint: "tickets.list",
      method: "GET" as const,
      path: `/api/orgs/acme/projects/core/tickets?status=in_progress&sort=${sortUpdated}`
    },
    {
      endpoint: "tickets.list",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/web/tickets?assignee=mine"
    },
    {
      endpoint: "tickets.textSearch",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/core/tickets/text-search?q=postgres"
    },
    {
      endpoint: "tickets.textSearch",
      method: "GET" as const,
      path: "/api/orgs/acme/projects/web/tickets/text-search?q=webhook+caching"
    },
    {
      endpoint: "tickets.get",
      method: "GET" as const,
      path: `/api/orgs/acme/projects/core/tickets/${core.commentedTicketIds[0]}`
    },
    {
      endpoint: "tickets.get",
      method: "GET" as const,
      path: `/api/orgs/acme/projects/core/tickets/${core.ticketIds[19]}`
    },
    {
      endpoint: "tickets.get",
      method: "GET" as const,
      path: `/api/orgs/acme/projects/web/tickets/${web.commentedTicketIds[0]}`
    },
    {
      endpoint: "tickets.get",
      method: "GET" as const,
      path: `/api/orgs/acme/projects/mobile/tickets/${mobile.ticketIds[5]}`
    },
    {
      endpoint: "tickets.get",
      method: "GET" as const,
      path: `/api/orgs/acme/projects/secret/tickets/${secret.ticketIds[0]}`
    },
    {
      endpoint: "tickets.content",
      method: "POST" as const,
      path: "/api/orgs/acme/projects/core/tickets/content",
      body: {
        ids: core.commentedTicketIds.slice(0, 6),
        kinds: ["Detail", "Comments", "Activity", "Subscribers", "Children"]
      }
    },
    {
      endpoint: "tickets.content",
      method: "POST" as const,
      path: "/api/orgs/acme/projects/web/tickets/content",
      body: {
        ids: web.ticketIds.slice(0, 5),
        kinds: ["Detail", "Comments", "Activity"]
      }
    },
    {
      endpoint: "tickets.activity",
      method: "GET" as const,
      path: `/api/orgs/acme/projects/core/tickets/${core.commentedTicketIds[0]}/activity`
    },
    {
      endpoint: "tickets.activity",
      method: "GET" as const,
      path: `/api/orgs/acme/projects/web/tickets/${web.ticketIds[10]}/activity`
    },
    {
      endpoint: "tickets.sequence",
      method: "GET" as const,
      path: `/api/orgs/acme/projects/core/tickets/${core.ticketIds[10]}/sequence?from=${fromSections}`
    }
  ]
}

const buildBadInputCases = () =>
  [
    {
      id: "bad:missing-org",
      endpoint: "bad-input",
      method: "GET",
      path: "/api/orgs/does-not-exist/projects",
      auth: "pm"
    },
    {
      id: "bad:missing-project",
      endpoint: "bad-input",
      method: "GET",
      path: "/api/orgs/acme/projects/does-not-exist",
      auth: "pm"
    },
    {
      id: "bad:missing-ticket",
      endpoint: "bad-input",
      method: "GET",
      path: "/api/orgs/acme/projects/core/tickets/CORE-999999",
      auth: "pm"
    },
    {
      id: "bad:invalid-ticket-id",
      endpoint: "bad-input",
      method: "GET",
      path: "/api/orgs/acme/projects/core/tickets/not_a_valid_id!!!",
      auth: "pm"
    },
    {
      id: "bad:invalid-sort-json",
      endpoint: "bad-input",
      method: "GET",
      path: "/api/orgs/acme/projects/core/tickets/sections?sort=not-json",
      auth: "pm"
    },
    {
      id: "bad:invalid-activity-cursor",
      endpoint: "bad-input",
      method: "GET",
      path: "/api/orgs/acme/projects/core/tickets/CORE-1/activity?cursor=broken-cursor",
      auth: "pm"
    },
    {
      id: "bad:invalid-content-payload",
      endpoint: "bad-input",
      method: "POST",
      path: "/api/orgs/acme/projects/core/tickets/content",
      body: { ids: [], kinds: ["Bogus"] },
      auth: "pm"
    },
    {
      id: "bad:empty-text-search",
      endpoint: "bad-input",
      method: "GET",
      path: "/api/orgs/acme/projects/core/tickets/text-search?q=",
      auth: "pm"
    }
  ] satisfies ReadonlyArray<ContractCase>

export const buildContractCases = (manifest: PerfManifest) => {
  const basePaths = buildBasePaths(manifest)
  const cases: Array<ContractCase> = []
  for (const [idx, item] of basePaths.entries()) {
    for (const auth of ["pm", "dev", "none"] as const) {
      cases.push({
        id: `${item.endpoint}#${idx}:${auth}`,
        endpoint: item.endpoint,
        method: item.method,
        path: item.path,
        body: item.body,
        auth
      })
    }
  }
  cases.push(...buildBadInputCases())
  return cases
}

const executeCase = async (
  baseUrl: string,
  cookies: Readonly<{ pm: string; dev: string }>,
  testCase: ContractCase
) => {
  const headers: Record<string, string> = {}
  if (testCase.auth === "pm") headers.cookie = cookies.pm
  if (testCase.auth === "dev") headers.cookie = cookies.dev
  if (testCase.body !== undefined) headers["content-type"] = "application/json"

  const res = await fetch(`${baseUrl}${testCase.path}`, {
    method: testCase.method,
    headers,
    body:
      testCase.body === undefined ? undefined : JSON.stringify(testCase.body)
  })
  const text = await res.text()
  let parsed: unknown = text
  try {
    parsed = text.length > 0 ? canonicalize(JSON.parse(text)) : ""
  } catch {
    parsed = text
  }
  const keyHeaders: Record<string, string | null> = {}
  for (const h of KEY_HEADERS) {
    keyHeaders[h] = res.headers.get(h)
  }
  return {
    id: testCase.id,
    endpoint: testCase.endpoint,
    method: testCase.method,
    path: testCase.path,
    auth: testCase.auth,
    status: res.status,
    headers: keyHeaders,
    body: parsed
  } satisfies ContractSnapshotEntry
}

export const runContractLock = async (
  options: Readonly<{
    mode: "record" | "verify"
    baseUrl: string
    cookies: Readonly<{ pm: string; dev: string }>
    manifest: PerfManifest
    snapshotPath: string
  }>
) => {
  const cases = buildContractCases(options.manifest)
  if (options.mode === "record") {
    if (existsSync(options.snapshotPath)) {
      throw new Error(
        `Refusing to overwrite existing contract snapshot at ${options.snapshotPath}. Record it once and never re-record.`
      )
    }
    const results: Array<ContractSnapshotEntry> = []
    for (const c of cases) {
      const entry = await executeCase(options.baseUrl, options.cookies, c)
      if (entry.status >= 500) {
        throw new Error(
          `Refusing to record 5xx response for ${entry.id}: ${entry.status}`
        )
      }
      if (
        entry.auth === "pm" &&
        entry.endpoint !== "bad-input" &&
        entry.status !== 200
      ) {
        throw new Error(
          `Expected 200 for pm on ${entry.id}, got ${entry.status}`
        )
      }
      results.push(entry)
    }
    await writeFile(
      options.snapshotPath,
      JSON.stringify(results, null, 2) + "\n",
      "utf8"
    )
    return { total: results.length, failures: [] as ReadonlyArray<string> }
  }

  const expected = JSON.parse(
    await readFile(options.snapshotPath, "utf8")
  ) as ReadonlyArray<ContractSnapshotEntry>
  const expectedById = new Map(expected.map((e) => [e.id, e]))
  const failures: Array<string> = []

  for (const c of cases) {
    const actual = await executeCase(options.baseUrl, options.cookies, c)
    const exp = expectedById.get(c.id)
    if (!exp) {
      failures.push(`[${c.id}] missing from snapshot`)
      continue
    }
    if (actual.status !== exp.status) {
      failures.push(
        `[${c.id}] status mismatch: expected ${exp.status}, got ${actual.status}`
      )
      continue
    }
    if (JSON.stringify(actual.headers) !== JSON.stringify(exp.headers)) {
      failures.push(
        `[${c.id}] header mismatch: expected ${JSON.stringify(exp.headers)}, got ${JSON.stringify(actual.headers)}`
      )
      continue
    }
    const expBody = JSON.stringify(exp.body)
    const actBody = JSON.stringify(actual.body)
    if (expBody !== actBody) {
      failures.push(
        `[${c.id}] body mismatch (expected ${expBody.length} chars, got ${actBody.length} chars)\n  expected: ${expBody.slice(0, 240)}\n  actual:   ${actBody.slice(0, 240)}`
      )
    }
  }
  return { total: cases.length, failures }
}

if (import.meta.main) {
  const mode = process.argv.includes("--record") ? "record" : "verify"
  const root = path.resolve(import.meta.dir, "../../../..")
  const snapshotPath = path.join(
    root,
    "apps/backend/scripts/perf/contract-snapshot.json"
  )
  const existingUrl = process.env.PERF_BASE_URL
  const pmCookie = process.env.PERF_COOKIE_PM
  const devCookie = process.env.PERF_COOKIE_DEV

  if (existingUrl && pmCookie && devCookie) {
    const manifest = await loadManifest(root)
    const { total, failures } = await runContractLock({
      mode,
      baseUrl: existingUrl,
      cookies: { pm: pmCookie, dev: devCookie },
      manifest,
      snapshotPath
    })
    if (failures.length > 0) {
      process.stderr.write(
        `Contract lock FAILED (${failures.length}/${total}):\n${failures.join("\n")}\n`
      )
      process.exit(1)
    }
    process.stdout.write(
      `Contract lock ${mode} PASSED (${total}/${total} cases)\n`
    )
  } else {
    const server = await startPerfServer({ root, quiet: true })
    try {
      const { total, failures } = await runContractLock({
        mode,
        baseUrl: server.baseUrl,
        cookies: server.cookies,
        manifest: server.manifest,
        snapshotPath
      })
      if (failures.length > 0) {
        process.stderr.write(
          `Contract lock FAILED (${failures.length}/${total}):\n${failures.join("\n")}\n`
        )
        process.exit(1)
      }
      process.stdout.write(
        `Contract lock ${mode} PASSED (${total}/${total} cases)\n`
      )
    } finally {
      await server.stop()
    }
  }
}
