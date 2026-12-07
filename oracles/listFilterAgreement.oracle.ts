/*
This oracle owns the promise that a list's filter means the same thing on
both sides: the tickets the server lists for a query are exactly the
tickets `matchesTicketQuery` accepts. Every list guesses with
`matchesTicketQuery` whether an edited row still belongs (the sprint,
backlog and epic sections, the board, view counts, quick create), and the
server's own test fake uses it as the list filter, so the two must agree.

```ts
server.query(tickets, { tags: ["ui"], q: "οδος" }).ids
  == tickets.filter((t) => matchesTicketQuery(t, query, viewer, "points")).ids
search("σ") // → finds "ΟΔΟΣ": both sides fold case the same way
```

Why can they disagree? The server filters in SQL and the client in
TypeScript, written apart. Search is the sharpest case: Postgres lowercases
by its locale, letter by letter, while JavaScript lowercases a whole string
with context, so a Greek word ending in Σ, or a Turkish İ, lowercases
differently on each side.

Law A1, adopted by Luuk Munneke (GitHub Atchferox), 2026-12-04, with his
decision the same day that search folds case the same way on both sides:
each letter is lowercased on its own, İ becomes i, and ς counts as σ. For
every set of tickets and every list query (status, type, excluded type,
assignee, tags, branch, pull request, parent, estimate, flag, updated
after, search, archived), the server lists exactly the tickets
`matchesTicketQuery` accepts, and both are the tickets the model accepts:

- archived: a ticket shows only in the view of its own kind;
- a list filter that names nothing matches nothing;
- type `none` is a ticket without a type;
- assignee: `mine` is the viewer, `unassigned` a ticket with nobody on it,
  and an agent assignee counts as the person who owns it;
- estimate: the project's unit decides; `stale` is an estimate in another
  unit;
- updated after: strictly later;
- search: the trimmed, folded query is part of the folded title or id;
  an empty query matches everything.

How the oracle knows. The model applies those rules to the generated
tickets. The driver writes the tickets into the real ticket index in
Postgres, runs the query through `TicketIndex.query`, and runs
`matchesTicketQuery` over every ticket the index holds.

Limits. The blocked filter is not generated: it reads the open blocker
count, which the row-relation oracle owns. An agent id in the assignee
filter is not generated: only the API can send one. Sub-tickets nested under
a matching parent depend on another row and are not judged. Needs a
migrated test database in PROJECTPROJECT_TEST_DATABASE_URL.
*/
import {
  type ConstructedHistory,
  differs,
  oracleProperty,
  pass,
  violation
} from "@tanstack/oracles"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as SqlClient from "effect/sql/SqlClient"
import type { SqlError } from "effect/sql/SqlError"
import fc from "fast-check"

const IDS = ["T-1", "T-2", "T-3"] as const
type Id = (typeof IDS)[number]
const STATUSES = ["todo", "doing", "done"] as const
const TYPES = [null, "bug", "chore"] as const
const PEOPLE = ["viewer", "u1", "agent:t3code:viewer", "agent:t3code:u1"]
const TIMES = [
  "2026-01-01T00:00:00.000Z",
  "2026-01-01T00:00:00.001Z",
  "2026-01-02T00:00:00.000Z"
] as const
// Letters whose case differs between languages and libraries, and the
// characters a LIKE pattern treats specially.
const LETTERS = [
  "a",
  "i",
  "I",
  "İ",
  "ı",
  "σ",
  "Σ",
  "ς",
  "ß",
  "ẞ",
  "k",
  "K",
  "ǅ",
  "ǆ",
  "é",
  "É",
  "%",
  "_",
  "\\",
  " ",
  "-",
  "1"
] as const

type Ticket = Readonly<{
  title: string
  status: (typeof STATUSES)[number]
  type: (typeof TYPES)[number]
  tags: ReadonlyArray<string>
  branch: boolean
  pr: boolean
  assignees: ReadonlyArray<string>
  parent: boolean
  estimate: "none" | "points" | "tshirt"
  flagged: boolean
  archived: boolean
  updatedAt: (typeof TIMES)[number]
  blockedBy: Id | null
}>

type Query = Readonly<{
  archived?: boolean
  status?: ReadonlyArray<(typeof STATUSES)[number]>
  type?: ReadonlyArray<"none" | "bug" | "chore">
  excludeType?: ReadonlyArray<"none" | "bug">
  assignee?: ReadonlyArray<"mine" | "unassigned" | "u1">
  tags?: ReadonlyArray<"ui" | "api">
  hasBranch?: boolean
  hasPr?: boolean
  parent?: ReadonlyArray<"none" | "T-1">
  estimate?: ReadonlyArray<"none" | "any" | "stale" | "M">
  flagged?: boolean
  blocked?: boolean
  updatedAfter?: (typeof TIMES)[number]
  q?: string
}>

type History = Readonly<{
  tickets: Readonly<Record<Id, Ticket>>
  query: Query
}>

const fold = (text: string) =>
  Array.from(text, (letter) => (letter === "İ" ? "i" : letter.toLowerCase()))
    .join("")
    .replaceAll("ς", "σ")

const owner = (assignee: string) =>
  assignee.startsWith("agent:t3code:")
    ? assignee.slice("agent:t3code:".length)
    : assignee

const unique = <A>(values: ReadonlyArray<A> | undefined) =>
  values === undefined ? undefined : [...new Set(values)]

// Drafts may repeat list values and block a ticket by itself; every reader
// drops those first.
const normalized = (history: History) => {
  const q = history.query
  const tickets = { ...history.tickets }
  for (const id of IDS)
    if (tickets[id].blockedBy === id)
      tickets[id] = { ...tickets[id], blockedBy: null }
  return {
    tickets,
    query: {
      ...q,
      status: unique(q.status),
      type: unique(q.type),
      excludeType: unique(q.excludeType),
      assignee: unique(q.assignee),
      tags: unique(q.tags),
      parent: unique(q.parent),
      estimate: unique(q.estimate)
    }
  }
}

const accepts = (
  id: Id,
  ticket: Ticket,
  query: Query,
  tickets: Readonly<Record<Id, Ticket>>
) => {
  const someOf = <A>(
    wanted: ReadonlyArray<A> | undefined,
    ok: (a: A) => boolean
  ) => wanted === undefined || wanted.some(ok)
  const typeKey = ticket.type === null ? "none" : ticket.type
  const parent = ticket.parent && id !== "T-1" ? "T-1" : "none"
  const active = ticket.estimate === "points"
  const needle = fold((query.q ?? "").trim())
  const blocker = ticket.blockedBy === null ? null : tickets[ticket.blockedBy]
  const blocked =
    blocker !== null && !blocker.archived && blocker.status !== "done"
  return (
    ticket.archived === (query.archived === true) &&
    someOf(query.status, (s) => s === ticket.status) &&
    someOf(query.type, (t) => t === typeKey) &&
    !(query.excludeType ?? []).some((t) => t === typeKey) &&
    someOf(query.assignee, (a) =>
      a === "unassigned"
        ? ticket.assignees.length === 0
        : ticket.assignees.some(
            (person) => owner(person) === (a === "mine" ? "viewer" : a)
          )
    ) &&
    someOf(query.tags, (tag) => ticket.tags.includes(tag)) &&
    (query.hasBranch === undefined || query.hasBranch === ticket.branch) &&
    (query.hasPr === undefined || query.hasPr === ticket.pr) &&
    (query.flagged === undefined || query.flagged === ticket.flagged) &&
    (query.blocked === undefined || query.blocked === blocked) &&
    someOf(query.parent, (p) => p === parent) &&
    someOf(query.estimate, (e) =>
      e === "none"
        ? !active
        : e === "any"
          ? active
          : e === "stale"
            ? ticket.estimate !== "none" && !active
            : false
    ) &&
    (query.updatedAfter === undefined ||
      Date.parse(ticket.updatedAt) > Date.parse(query.updatedAfter)) &&
    (needle === "" ||
      fold(ticket.title).includes(needle) ||
      fold(id).includes(needle))
  )
}

const expected = (history: History) => {
  const ids = IDS.filter((id) =>
    accepts(id, history.tickets[id], history.query, history.tickets)
  )
  return { server: ids, client: ids }
}

const isLetter = (letter: string): letter is (typeof LETTERS)[number] =>
  LETTERS.some((each) => each === letter)

const text = fc.array(fc.constantFrom(...LETTERS), { maxLength: 5 }).map(
  (letters) => letters.join(""),
  (value) => {
    if (typeof value !== "string") throw new Error("not a string")
    const letters = Array.from(value)
    if (!letters.every(isLetter)) throw new Error("not generator letters")
    return letters
  }
)

const ticket = fc.record({
  title: text,
  status: fc.constantFrom(...STATUSES),
  type: fc.constantFrom(...TYPES),
  tags: fc.subarray(["ui", "api"]),
  branch: fc.boolean(),
  pr: fc.boolean(),
  assignees: fc.subarray(PEOPLE),
  parent: fc.boolean(),
  estimate: fc.constantFrom(
    "none" as const,
    "points" as const,
    "tshirt" as const
  ),
  flagged: fc.boolean(),
  archived: fc.boolean(),
  updatedAt: fc.constantFrom(...TIMES),
  blockedBy: fc.constantFrom(null, ...IDS)
})

const list = <A extends string>(...values: ReadonlyArray<A>) =>
  fc.array(fc.constantFrom(...values), { maxLength: 3 })

const filters = {
  archived: fc.boolean(),
  status: list(...STATUSES),
  type: list("none" as const, "bug" as const, "chore" as const),
  excludeType: list("none" as const, "bug" as const),
  assignee: list("mine" as const, "unassigned" as const, "u1" as const),
  tags: list("ui" as const, "api" as const),
  hasBranch: fc.boolean(),
  hasPr: fc.boolean(),
  parent: list("none" as const, "T-1" as const),
  estimate: list(
    "none" as const,
    "any" as const,
    "stale" as const,
    "M" as const
  ),
  flagged: fc.boolean(),
  blocked: fc.boolean(),
  updatedAfter: fc.constantFrom(...TIMES),
  q: text
}

// Most queries hold one filter, so each filter decides the answer; some
// hold any mix.
const arbitrary = fc.record({
  tickets: fc.record({ "T-1": ticket, "T-2": ticket, "T-3": ticket }),
  query: fc.oneof(
    {
      weight: 3,
      arbitrary: fc.oneof(
        ...Object.entries(filters).map(([key, value]) =>
          fc.record({ [key]: value })
        )
      )
    },
    { weight: 1, arbitrary: fc.record(filters, { requiredKeys: [] }) }
  )
})

const states = [
  "a search with a letter that folds differently",
  "a list filter that names nothing",
  "an agent assignee",
  "a stale estimate",
  "an update in the same millisecond",
  "a blocker that is done or archived",
  "a search of only spaces"
] as const

const TRICKY: ReadonlySet<string> = new Set(["İ", "ı", "Σ", "ς", "σ", "ẞ", "K"])

const reached = (history: History) => {
  const q = history.query
  const tickets = Object.values(history.tickets)
  const found: Array<(typeof states)[number]> = []
  if (q.q !== undefined && Array.from(q.q).some((l) => TRICKY.has(l)))
    found.push("a search with a letter that folds differently")
  if (
    [q.status, q.type, q.assignee, q.tags, q.parent, q.estimate].some(
      (values) => values !== undefined && values.length === 0
    )
  )
    found.push("a list filter that names nothing")
  if (
    q.assignee !== undefined &&
    tickets.some((t) => t.assignees.some((a) => a.startsWith("agent:")))
  )
    found.push("an agent assignee")
  if (q.estimate !== undefined && tickets.some((t) => t.estimate === "tshirt"))
    found.push("a stale estimate")
  if (
    q.updatedAfter !== undefined &&
    tickets.some((t) => t.updatedAt === q.updatedAfter)
  )
    found.push("an update in the same millisecond")
  if (
    q.blocked !== undefined &&
    tickets.some((t) => {
      const blocker = t.blockedBy === null ? null : history.tickets[t.blockedBy]
      return blocker !== null && (blocker.archived || blocker.status === "done")
    })
  )
    found.push("a blocker that is done or archived")
  if (q.q !== undefined && q.q.length > 0 && q.q.trim() === "")
    found.push("a search of only spaces")
  return found
}

const plain = {
  title: "a1",
  status: "todo",
  type: null,
  tags: [],
  branch: false,
  pr: false,
  assignees: [],
  parent: false,
  estimate: "none",
  flagged: false,
  archived: false,
  updatedAt: TIMES[0],
  blockedBy: null
} as const satisfies Ticket

const base = {
  tickets: { "T-1": plain, "T-2": plain, "T-3": plain },
  query: {}
} satisfies History

const constructed: ReadonlyArray<ConstructedHistory<History>> = [
  {
    name: "a Greek word searched with σ",
    enters: ["a search with a letter that folds differently"],
    build: () => ({
      ...base,
      tickets: { ...base.tickets, "T-1": { ...plain, title: "aΣΣ" } },
      query: { q: "σ" }
    })
  },
  {
    name: "a Greek word searched with its final ς",
    enters: ["a search with a letter that folds differently"],
    build: () => ({
      ...base,
      tickets: { ...base.tickets, "T-1": { ...plain, title: "aΣ" } },
      query: { q: "aς" }
    })
  },
  {
    name: "a Turkish İ searched",
    enters: ["a search with a letter that folds differently"],
    build: () => ({
      ...base,
      tickets: {
        ...base.tickets,
        "T-1": { ...plain, title: "İa" },
        "T-2": { ...plain, title: "ia" }
      },
      query: { q: "İ" }
    })
  },
  {
    name: "an empty tag filter",
    enters: ["a list filter that names nothing"],
    build: () => ({
      ...base,
      tickets: { ...base.tickets, "T-1": { ...plain, tags: ["ui"] } },
      query: { tags: [] }
    })
  },
  {
    name: "a ticket an agent works on, filtered to mine",
    enters: ["an agent assignee"],
    build: () => ({
      ...base,
      tickets: {
        ...base.tickets,
        "T-1": { ...plain, assignees: ["agent:t3code:viewer"] }
      },
      query: { assignee: ["mine"] }
    })
  },
  {
    name: "a t-shirt estimate in a points project",
    enters: ["a stale estimate"],
    build: () => ({
      ...base,
      tickets: { ...base.tickets, "T-1": { ...plain, estimate: "tshirt" } },
      query: { estimate: ["stale"] }
    })
  },
  {
    name: "updated in the same millisecond as the filter",
    enters: ["an update in the same millisecond"],
    build: () => ({
      ...base,
      tickets: { ...base.tickets, "T-2": { ...plain, updatedAt: TIMES[1] } },
      query: { updatedAfter: TIMES[0] }
    })
  },
  {
    name: "blocked only by a done ticket",
    enters: ["a blocker that is done or archived"],
    build: () => ({
      ...base,
      tickets: {
        ...base.tickets,
        "T-1": { ...plain, blockedBy: "T-2" },
        "T-2": { ...plain, status: "done" },
        "T-3": { ...plain, blockedBy: "T-1" }
      },
      query: { blocked: true }
    })
  },
  {
    name: "a search of only spaces",
    enters: ["a search of only spaces"],
    build: () => ({ ...base, query: { q: "  " } })
  }
]

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL
if (databaseUrl !== undefined) process.env.DATABASE_URL = databaseUrl

const runtime = (async () => {
  const [{ DbLive, PgLive }, Layer, ManagedRuntime] = await Promise.all([
    import("../packages/db/src/index"),
    import("effect/Layer"),
    import("effect/ManagedRuntime")
  ])
  const TicketIndexServices =
    await import("../packages/server-core/src/tickets/indexLayer")
  const TicketBranchIndex =
    await import("../packages/server-core/src/git/TicketBranchIndex")
  const TicketDocs =
    await import("../packages/server-core/src/tickets/TicketDocs")
  const none = () => Effect.die(new Error("unexpected TicketDocs call"))
  const docs = Layer.succeed(TicketDocs.TicketDocs, {
    listIds: none,
    read: none,
    create: none,
    write: none,
    update: none,
    remove: none,
    scanRaw: () => Effect.succeed([]),
    readRaw: none
  })
  return ManagedRuntime.make(
    Layer.mergeAll(
      TicketIndexServices.layer.pipe(Layer.provide(docs)),
      TicketBranchIndex.layer
    ).pipe(Layer.provideMerge(DbLive.pipe(Layer.provideMerge(PgLive))))
  )
})()

type Observe = (checkpoint: string, value: unknown) => void

let histories = 0

const observeQuery = async (history: History, observe: Observe) => {
  if (databaseUrl === undefined)
    throw new Error(
      "set PROJECTPROJECT_TEST_DATABASE_URL to a migrated database"
    )
  const [shared, testing, TicketIndex] = await Promise.all([
    import("@pp/shared"),
    import("../packages/server-core/src/tickets/testing"),
    import("../packages/server-core/src/tickets/TicketIndex")
  ])
  const run = await runtime
  const stamp = `${Math.floor(performance.timeOrigin)}${histories++}`
  const org = `oracle-${stamp}`
  const project = `00000000-0000-4000-8000-${stamp.slice(-12).padStart(12, "0")}`
  const sql = (
    run: (client: SqlClient.SqlClient) => Effect.Effect<unknown, SqlError>
  ) =>
    Effect.flatMap(SqlClient.SqlClient, (client) => Effect.asVoid(run(client)))
  await run.runPromise(
    Effect.andThen(
      sql(
        (s) =>
          s`insert into organization (id, name, slug, created_at) values (${org}, ${org}, ${org}, now())`
      ),
      sql(
        (s) =>
          s`insert into project_index (id, slug, organization_id, key, name, icon, color, created_by, created_at, estimation) values (${project}, ${org}, ${org}, 'T', 'P', 'folder', 'blue', 'u', now(), 'points')`
      )
    )
  )
  try {
    const sort = { key: "id", dir: "asc" } as const
    const viewer = shared.UserId.make("viewer")
    const filter = Schema.decodeSync(shared.TicketListQuery)({
      ...history.query,
      sort
    })
    const estimate = Schema.decodeUnknownSync(shared.Estimate)
    const ids = await run.runPromise(
      Effect.gen(function* () {
        const index = yield* TicketIndex.TicketIndex
        const project = yield* index.projectFor(org, org)
        for (const id of IDS) {
          const t = history.tickets[id]
          yield* index.upsertTicket(
            project,
            testing.makeTicketDocument(id, {
              title: t.title,
              status: testing.ticketStatus(t.status),
              type: t.type === null ? null : shared.TypeKey.make(t.type),
              tags: t.tags.map((tag) => shared.TagName.make(tag)),
              branch: t.branch ? "feature" : null,
              pr: t.pr ? 7 : null,
              assignees: [...t.assignees],
              ...(t.parent && id !== "T-1"
                ? { parent: testing.ticketId("T-1") }
                : {}),
              ...(t.estimate === "points"
                ? { estimate: estimate({ unit: "points", value: 3 }) }
                : t.estimate === "tshirt"
                  ? { estimate: estimate({ unit: "tshirt", value: "M" }) }
                  : {}),
              ...(t.flagged
                ? { flag: { by: "u1", at: testing.isoDate(TIMES[0]) } }
                : {}),
              ...(t.blockedBy === null
                ? {}
                : { blockedBy: [testing.ticketId(t.blockedBy)] }),
              archivedAt: t.archived ? testing.isoDate(TIMES[2]) : null,
              updatedAt: testing.isoDate(t.updatedAt)
            })
          )
        }
        const listed = yield* index.query(project, filter, {
          viewerId: "viewer",
          limit: 100
        })
        const every = [
          ...(yield* index.query(
            project,
            { sort },
            { viewerId: "viewer", limit: 100 }
          )),
          ...(yield* index.query(
            project,
            { sort, archived: true },
            { viewerId: "viewer", limit: 100 }
          ))
        ]
        return {
          server: listed.map((row) => row.entry.id),
          client: every
            .filter((row) =>
              shared.matchesTicketQuery(row.entry, filter, viewer, "points")
            )
            .map((row) => row.entry.id)
            .toSorted()
        }
      })
    )
    observe("server", ids.server)
    observe("client", ids.client)
  } finally {
    await run.runPromise(
      sql((s) => s`delete from organization where id = ${org}`)
    )
  }
}

const LAW = "A1 the client's filter is the server's"

oracleProperty({
  id: "list-filter-agreement",
  law: {
    statement:
      "For every set of tickets and every list query, the server lists exactly the tickets matchesTicketQuery accepts, and both are the tickets the stated filter rules accept, with search folding case the same way on both sides (each letter lowercased on its own, İ as i, ς as σ).",
    authority:
      "Law A1, adopted by Luuk Munneke (GitHub Atchferox), 2026-12-04, with his decision that search folds case the same way on both sides. Filter fields: packages/shared/src/filters/Ticket.ts (TicketFilter descriptions).",
    limits:
      "No agent id in the assignee filter, no nested sub-tickets. Needs a migrated test database in PROJECTPROJECT_TEST_DATABASE_URL."
  },
  owns: [
    "packages/shared/src/filters/match.ts#matchesTicketQuery",
    "packages/shared/src/filters/match.ts#matchesTicketFilter"
  ],
  histories: {
    arbitrary,
    states: [...states],
    runs: 100,
    fixedSeeds: [1],
    constructed
  },
  reached: (history) => reached(normalized(history)),
  model: (history) => expected(normalized(history)),
  driver: async (history, observe) => {
    try {
      await observeQuery(normalized(history), observe)
    } catch (error) {
      observe("error", String(error))
    }
  },
  check: (_history, observations, model) => {
    const error = observations.find((o) => o.checkpoint === "error")
    if (error !== undefined)
      return violation("error", `production threw ${String(error.value)}`, LAW)
    for (const side of ["server", "client"] as const) {
      const found = differs(
        side,
        LAW,
        observations.find((o) => o.checkpoint === side)?.value,
        model[side]
      )
      if (found !== undefined) return found
    }
    return pass
  },
  calibrations: [
    {
      name: "a server that lists one ticket too many",
      law: LAW,
      history: { constructed: "an empty tag filter" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "server" ? { ...o, value: ["T-1"] } : o
        )
    }
  ]
})
