/*
This oracle owns the promise that a ticket list's relation counts, guessed
the moment a relation is marked or a ticket is archived or deleted, are the
counts the server will send. The list rows show open blockers, open
blocking, related and duplicate counts, and carry the links behind them;
`ticketRowActions` changes both before the server answers, and the
not-blocked backlog drops a row the moment it gains an open blocker. It
owns `ticketRowActions` (mark and remove), the row patch in
`applyTicketPatch`, and the backlog's row patch.

```ts
mark(T-1 blockedBy T-2) // → T-1 openBlockerCount + 1, T-2 openBlockingCount + 1
mark(T-1 blockedBy T-2) again // → no change: the server keeps one link
archive(T-2) // → T-1 openBlockerCount - 1: an archived blocker no longer counts
```

Why can a guess that adds one per mark be wrong? The server keeps each
relation once, so marking a relation that is already there changes
nothing, while a list that only knows counts adds one again. And a ticket
that leaves the project's open tickets stops counting for every ticket it
was linked to, which a list that only knows counts cannot undo.

Law D1, adopted by Luuk Munneke (GitHub Atchferox), 2026-12-04, with his
decisions the same day that the list guesses only what it knows and that
list rows carry their links: after any series of marks, archives (as a
duplicate or not) and deletes that the server accepts, every row the list
shows has the counts the server's index computes (`TicketIndex`
`openBlockerCountOf`, `relatedCountOf`, `directedCountOf`) over the links
the list knows: the links it loaded, and every link a mark adds except a
blocker link while the project's statuses are not loaded, since the list
cannot tell then whether the blocker counts. A row that came without links
(a ticket created in the list) keeps its blocker, blocking and related
counts. The list drops removed rows
and, in the not-blocked view, every row it counts as newly blocked; it
keeps every other row it first showed. Series include relations that
already exist, the same relation marked twice before either write answers,
tickets in a custom finished status, archived and deleted tickets, and the
project's statuses not yet loaded.

How the oracle knows. The model keeps the relations as edges and counts
them the way the index's SQL does: open blockers and open blocking are
`blocked_by` links to tickets that are neither archived, deleted nor in a
finished status, related counts distinct related tickets that are neither
archived nor deleted, and duplicates count `duplicate_of` links in from
tickets that still exist. The server accepts a mark unless it is to itself,
to a deleted ticket, or closes a blocking loop; an archive or delete of a
ticket that is still open; and an archive as a duplicate unless the
original is a duplicate or the ticket has duplicates. The driver loads the
real backlog against a stubbed server that serves each row with its links
and holds every write open, runs each step through the real row actions,
and records the rows the list shows.

Limits. Steps never fail on the server, so rollback is not judged. Unmark,
status changes and sub-tickets are not generated. One project, one list
view at a time.
*/
import { TicketId, TicketStatus } from "@pp/shared"
import { makeTicket } from "@pp/shared/tickets/testing"
import {
  type ConstructedHistory,
  differs,
  oracleProperty,
  pass,
  violation
} from "@tanstack/oracles"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import fc from "fast-check"
import { vi } from "vitest"

const IDS = ["T-1", "T-2", "T-3", "T-4", "T-5"] as const
type Id = (typeof IDS)[number]
// T-5 is archived from the start: it can be linked but is never a row.
const ARCHIVED_AT_START: ReadonlySet<Id> = new Set(["T-5"])
const NONE: ReadonlySet<Id> = new Set()
const STATUSES = ["todo", "done", "shipped"] as const
type Status = (typeof STATUSES)[number]
// `done` is finished without the project's statuses; `shipped` only once
// they have loaded.
const FINISHED: ReadonlySet<Status> = new Set(["done", "shipped"])

type Edge = Readonly<{
  kind: "blocked_by" | "related" | "duplicate_of"
  from: Id
  to: Id
}>
type Relation = "blockedBy" | "blocking" | "related"
type Mark = Readonly<{
  kind: "mark"
  relation: Relation
  source: Id
  target: Id
}>
type Step =
  | Mark
  | Readonly<{ kind: "archive"; ticket: Id; duplicateOf: Id | null }>
  | Readonly<{ kind: "delete"; ticket: Id }>

type History = Readonly<{
  view: "all" | "notBlocked"
  statusesLoaded: boolean
  statuses: Readonly<Record<Id, Status>>
  // Rows the list holds without their links.
  unlinked: ReadonlyArray<Id>
  edges: ReadonlyArray<Edge>
  steps: ReadonlyArray<Step>
}>

type State = Readonly<{
  edges: ReadonlyArray<Edge>
  archived: ReadonlySet<Id>
  deleted: ReadonlySet<Id>
}>

const gone = (state: State, id: Id) =>
  state.archived.has(id) || state.deleted.has(id)

const blocksTransitively = (edges: ReadonlyArray<Edge>, from: Id, to: Id) => {
  const seen = new Set<Id>()
  const queue = [from]
  for (const id of queue) {
    if (id === to) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const edge of edges)
      if (edge.kind === "blocked_by" && edge.from === id) queue.push(edge.to)
  }
  return false
}

const hasEdge = (edges: ReadonlyArray<Edge>, edge: Edge) =>
  edges.some(
    (e) => e.kind === edge.kind && e.from === edge.from && e.to === edge.to
  )

// The `blocked_by` or `related` edge a mark writes, owned as the server owns it.
const markEdge = (step: Mark) =>
  ({
    kind: step.relation === "related" ? "related" : "blocked_by",
    from: step.relation === "blocking" ? step.target : step.source,
    to: step.relation === "blocking" ? step.source : step.target
  }) satisfies Edge

const linkExists = (edges: ReadonlyArray<Edge>, edge: Edge) =>
  edge.kind === "related"
    ? edges.some(
        (e) =>
          e.kind === "related" &&
          ((e.from === edge.from && e.to === edge.to) ||
            (e.from === edge.to && e.to === edge.from))
      )
    : hasEdge(edges, edge)

const accepts = (state: State, step: Step) => {
  if (step.kind === "mark") {
    if (
      step.source === step.target ||
      gone(state, step.source) ||
      state.deleted.has(step.target)
    )
      return false
    const edge = markEdge(step)
    return (
      edge.kind === "related" ||
      !blocksTransitively(state.edges, edge.to, edge.from)
    )
  }
  if (gone(state, step.ticket)) return false
  if (step.kind === "delete" || step.duplicateOf === null) return true
  const original = step.duplicateOf
  return (
    original !== step.ticket &&
    !gone(state, original) &&
    !state.edges.some(
      (e) =>
        e.kind === "duplicate_of" &&
        (e.from === original || e.to === step.ticket)
    )
  )
}

const applyStep = (state: State, step: Step) => {
  if (step.kind === "mark") {
    const edge = markEdge(step)
    return linkExists(state.edges, edge)
      ? state
      : { ...state, edges: [...state.edges, edge] }
  }
  if (step.kind === "delete")
    return { ...state, deleted: new Set([...state.deleted, step.ticket]) }
  return {
    ...state,
    edges:
      step.duplicateOf === null
        ? state.edges
        : [
            ...state.edges,
            { kind: "duplicate_of", from: step.ticket, to: step.duplicateOf }
          ],
    archived: new Set([...state.archived, step.ticket])
  } satisfies State
}

// What the list knows of a step: a blocker mark while the statuses are not
// loaded adds nothing it can count.
const knownStep = (history: History, step: Step) =>
  step.kind === "mark" && step.relation !== "related" && !history.statusesLoaded
    ? null
    : step

const initialState = (history: History) =>
  ({
    edges: history.edges,
    archived: ARCHIVED_AT_START,
    deleted: NONE
  }) satisfies State

const statesAfter = (
  history: History,
  view: (step: Step) => Step | null = (step) => step
) => {
  const states: Array<State> = [initialState(history)]
  for (const step of history.steps) {
    const state = states.at(-1) ?? initialState(history)
    const seen = view(step)
    states.push(seen === null ? state : applyStep(state, seen))
  }
  return states
}

const relatedTo = (state: State, id: Id) =>
  new Set(
    state.edges.flatMap((e) =>
      e.kind !== "related"
        ? []
        : e.from === id
          ? [e.to]
          : e.to === id
            ? [e.from]
            : []
    )
  )

const isOpen = (history: History, state: State, other: Id) =>
  !gone(state, other) && !FINISHED.has(history.statuses[other])

const serverLinks = (history: History, state: State, id: Id) => {
  const link = (other: Id, open: boolean) => ({
    id: TicketId.make(other),
    open
  })
  const blockedBy = state.edges.filter((e) => e.kind === "blocked_by")
  return {
    blockedBy: blockedBy.flatMap((e) =>
      e.from === id && !state.deleted.has(e.to)
        ? [link(e.to, isOpen(history, state, e.to))]
        : []
    ),
    blocking: blockedBy.flatMap((e) =>
      e.to === id && !state.deleted.has(e.from)
        ? [link(e.from, isOpen(history, state, e.from))]
        : []
    ),
    related: [...relatedTo(state, id)].flatMap((other) =>
      state.deleted.has(other) ? [] : [link(other, !gone(state, other))]
    )
  }
}

const serverCounts = (history: History, state: State, id: Id) => {
  const links = serverLinks(history, state, id)
  const open = (list: ReadonlyArray<Readonly<{ open: boolean }>>) =>
    list.filter((link) => link.open).length
  return {
    openBlockerCount: open(links.blockedBy),
    openBlockingCount: open(links.blocking),
    relatedCount: open(links.related),
    duplicateCount: state.edges.filter(
      (e) =>
        e.kind === "duplicate_of" && e.to === id && !state.deleted.has(e.from)
    ).length
  }
}

const inServerView = (history: History, state: State, id: Id) =>
  !gone(state, id) &&
  (history.view === "all" ||
    serverCounts(history, state, id).openBlockerCount === 0)

const expectedRows = (history: History) => {
  const known = statesAfter(history, (step) => knownStep(history, step))
  const first = known[0]
  const last = known.at(-1) ?? first
  const unlinked = (id: Id) => history.unlinked.includes(id)
  const newlyBlocked = (id: Id) =>
    history.view === "notBlocked" &&
    !unlinked(id) &&
    known.some(
      (state, index) =>
        index > 0 &&
        serverCounts(history, state, id).openBlockerCount >
          serverCounts(history, known[index - 1], id).openBlockerCount
    )
  return IDS.filter(
    (id) =>
      inServerView(history, first, id) && !gone(last, id) && !newlyBlocked(id)
  ).map((id) => ({
    id,
    ...(unlinked(id)
      ? {
          ...serverCounts(history, first, id),
          duplicateCount: serverCounts(history, last, id).duplicateCount
        }
      : serverCounts(history, last, id))
  }))
}

// Generation: draw freely, then keep only what the server would accept.
const rawEdge = fc.record({
  kind: fc.constantFrom("blocked_by" as const, "related" as const),
  from: fc.constantFrom(...IDS),
  to: fc.constantFrom(...IDS)
})
const rawStep = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("mark" as const),
      relation: fc.constantFrom(
        "blockedBy" as const,
        "blocking" as const,
        "related" as const
      ),
      source: fc.constantFrom(...IDS),
      target: fc.constantFrom(...IDS)
    })
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("archive" as const),
      ticket: fc.constantFrom(...IDS),
      duplicateOf: fc.constantFrom(...IDS, null)
    })
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("delete" as const),
      ticket: fc.constantFrom(...IDS)
    })
  }
)

const validEdges = (edges: ReadonlyArray<Edge>) => {
  const kept: Array<Edge> = []
  for (const edge of edges)
    if (
      edge.from !== edge.to &&
      !linkExists(kept, edge) &&
      !(
        edge.kind === "blocked_by" &&
        blocksTransitively(kept, edge.to, edge.from)
      )
    )
      kept.push(edge)
  return kept
}

const acceptedSteps = (
  base: Omit<History, "steps">,
  steps: ReadonlyArray<Step>
) => {
  let state = initialState({ ...base, steps: [] })
  const kept: Array<Step> = []
  for (const step of steps) {
    if (!accepts(state, step)) continue
    kept.push(step)
    state = applyStep(state, step)
  }
  return kept
}

const normalized = (history: History) => {
  const base = { ...history, edges: validEdges(history.edges) }
  return { ...base, steps: acceptedSteps(base, history.steps) }
}

// Drafts may hold steps the server refuses; every reader drops them first.
const arbitrary = fc.record({
  view: fc.constantFrom("all" as const, "notBlocked" as const),
  statusesLoaded: fc.boolean(),
  statuses: fc.record({
    "T-1": fc.constantFrom(...STATUSES),
    "T-2": fc.constantFrom(...STATUSES),
    "T-3": fc.constantFrom(...STATUSES),
    "T-4": fc.constantFrom(...STATUSES),
    "T-5": fc.constantFrom(...STATUSES)
  }),
  unlinked: fc.subarray(["T-1", "T-2", "T-3", "T-4"] as const, {
    maxLength: 1
  }),
  edges: fc.array(rawEdge, { maxLength: 5 }),
  steps: fc.array(rawStep, { minLength: 1, maxLength: 6 })
})

const states = [
  "a mark of a relation that already exists",
  "a relation marked twice before either write answers",
  "a custom finished ticket marked before statuses load",
  "an archived ticket that counted for a row",
  "a deleted ticket that counted for a row",
  "a row the not-blocked view drops",
  "a step that changes a row without links"
] as const

const sameLink = (a: Mark, b: Mark) => {
  const x = markEdge(a)
  const y = markEdge(b)
  return x.kind === y.kind && linkExists([x], y)
}

const stepStates = (
  history: History,
  server: ReadonlyArray<State>,
  step: Step,
  index: number
) => {
  const state = server[index]
  const after = server[index + 1]
  if (step.kind === "mark")
    return [
      ...(linkExists(state.edges, markEdge(step))
        ? ["a mark of a relation that already exists"]
        : []),
      ...(history.steps
        .slice(0, index)
        .some((earlier) => earlier.kind === "mark" && sameLink(earlier, step))
        ? ["a relation marked twice before either write answers"]
        : []),
      ...(!history.statusesLoaded &&
      (history.statuses[step.source] === "shipped" ||
        history.statuses[step.target] === "shipped")
        ? ["a custom finished ticket marked before statuses load"]
        : []),
      ...(history.view === "notBlocked" &&
      IDS.some(
        (id) =>
          inServerView(history, state, id) && !inServerView(history, after, id)
      )
        ? ["a row the not-blocked view drops"]
        : [])
    ]
  const counted = state.edges.some(
    (e) =>
      e.kind !== "duplicate_of" &&
      (e.from === step.ticket || e.to === step.ticket)
  )
  if (!counted) return []
  return step.kind === "delete"
    ? ["a deleted ticket that counted for a row"]
    : ["an archived ticket that counted for a row"]
}

const reached = (history: History) => {
  const server = statesAfter(history)
  const first = server[0]
  const last = server.at(-1) ?? first
  const linkedCountsChange = (id: Id) => {
    const before = serverCounts(history, first, id)
    const after = serverCounts(history, last, id)
    return (
      before.openBlockerCount !== after.openBlockerCount ||
      before.openBlockingCount !== after.openBlockingCount ||
      before.relatedCount !== after.relatedCount
    )
  }
  return [
    ...history.steps.flatMap((step, index) =>
      stepStates(history, server, step, index)
    ),
    ...(history.unlinked.some(linkedCountsChange)
      ? ["a step that changes a row without links"]
      : [])
  ]
}

const base = {
  view: "all",
  statusesLoaded: true,
  statuses: {
    "T-1": "todo",
    "T-2": "todo",
    "T-3": "todo",
    "T-4": "todo",
    "T-5": "todo"
  },
  unlinked: [],
  edges: [],
  steps: []
} satisfies History

const blockT1byT2 = {
  kind: "mark",
  relation: "blockedBy",
  source: "T-1",
  target: "T-2"
} satisfies Mark

const constructed: ReadonlyArray<ConstructedHistory<History>> = [
  {
    name: "a new blocker",
    enters: [],
    build: () => ({ ...base, steps: [blockT1byT2] })
  },
  {
    name: "a blocker marked again",
    enters: ["a mark of a relation that already exists"],
    build: () => ({
      ...base,
      edges: [{ kind: "blocked_by", from: "T-1", to: "T-2" }],
      steps: [blockT1byT2]
    })
  },
  {
    name: "a related ticket marked from the other side",
    enters: ["a mark of a relation that already exists"],
    build: () => ({
      ...base,
      edges: [{ kind: "related", from: "T-2", to: "T-1" }],
      steps: [
        { kind: "mark", relation: "related", source: "T-1", target: "T-2" }
      ]
    })
  },
  {
    name: "a blocker marked twice before either write answers",
    enters: [
      "a mark of a relation that already exists",
      "a relation marked twice before either write answers"
    ],
    build: () => ({
      ...base,
      steps: [
        blockT1byT2,
        { kind: "mark", relation: "blocking", source: "T-2", target: "T-1" }
      ]
    })
  },
  {
    name: "a shipped blocker before statuses load, in the not-blocked view",
    enters: ["a custom finished ticket marked before statuses load"],
    build: () => ({
      ...base,
      view: "notBlocked",
      statusesLoaded: false,
      statuses: { ...base.statuses, "T-2": "shipped" },
      steps: [blockT1byT2]
    })
  },
  {
    name: "a blocker archived as a duplicate",
    enters: ["an archived ticket that counted for a row"],
    build: () => ({
      ...base,
      edges: [{ kind: "blocked_by", from: "T-1", to: "T-2" }],
      steps: [{ kind: "archive", ticket: "T-2", duplicateOf: "T-3" }]
    })
  },
  {
    name: "a related ticket archived before statuses load",
    enters: ["an archived ticket that counted for a row"],
    build: () => ({
      ...base,
      statusesLoaded: false,
      edges: [
        { kind: "related", from: "T-1", to: "T-2" },
        { kind: "blocked_by", from: "T-3", to: "T-1" }
      ],
      steps: [{ kind: "archive", ticket: "T-1", duplicateOf: null }]
    })
  },
  {
    name: "a blocker deleted",
    enters: ["a deleted ticket that counted for a row"],
    build: () => ({
      ...base,
      edges: [{ kind: "blocked_by", from: "T-1", to: "T-2" }],
      steps: [{ kind: "delete", ticket: "T-2" }]
    })
  },
  {
    name: "a new blocker on a row without links",
    enters: ["a step that changes a row without links"],
    build: () => ({ ...base, unlinked: ["T-1"], steps: [blockT1byT2] })
  },
  {
    name: "a new blocker in the not-blocked view",
    enters: ["a row the not-blocked view drops"],
    build: () => ({ ...base, view: "notBlocked", steps: [blockT1byT2] })
  }
]

// One fetch for the whole file: the HTTP client keeps the first fetch it
// reads. Each history swaps in its own server.
let server: (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response> = () => Promise.reject(new Error("no server"))
vi.stubGlobal("location", new URL("http://localhost/"))
vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
  server(input, init)
)

const urlOf = (input: RequestInfo | URL) =>
  typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url

const CREATED = new Date("2026-01-01T00:00:00.000Z")
const ARCHIVED = new Date("2026-02-01T00:00:00.000Z")

const pending = () => new Promise<Response>(() => {})

const serve = async (history: History) => {
  const { Ticket, padNumericIdSort } = await import("@pp/shared")
  const Schema = await import("effect/Schema")
  const encodeTicket = Schema.encodeSync(Ticket)
  const state = initialState(history)
  const shown = IDS.filter((id) => inServerView(history, state, id))
  const bySection = new Map<Status, Array<Id>>()
  for (const id of shown)
    bySection.set(history.statuses[id], [
      ...(bySection.get(history.statuses[id]) ?? []),
      id
    ])
  const sections = Object.fromEntries(
    [...bySection].map(([status, ids]) => [
      status,
      {
        items: ids.map((id) => ({
          ticket: encodeTicket(
            makeTicket({
              id: TicketId.make(id),
              status: TicketStatus.make(history.statuses[id]),
              ...serverCounts(history, state, id),
              ...(history.unlinked.includes(id)
                ? {}
                : { links: serverLinks(history, state, id) })
            })
          ),
          orderKey: `${padNumericIdSort(id) ?? id}\u0000${id}`
        })),
        nextCursor: null
      }
    ])
  )
  const statuses = STATUSES.map((slug, index) => ({
    slug,
    label: slug,
    icon: "Circle",
    color: "#a3a3a3",
    phase: FINISHED.has(slug) ? "finished" : "unstarted",
    orderKey: `a${index}`,
    description: null,
    createdBy: "user-1",
    createdAt: CREATED.toISOString()
  }))
  server = (input, init) => {
    if (init?.method !== undefined && init.method !== "GET") return pending()
    if (urlOf(input).includes("/statuses"))
      return history.statusesLoaded
        ? Promise.resolve(Response.json(statuses))
        : pending()
    if (!urlOf(input).includes("/tickets/sections")) return pending()
    return Promise.resolve(
      Response.json({
        counts: {
          total: shown.length,
          byStatus: Object.fromEntries(
            [...bySection].map(([status, ids]) => [status, ids.length])
          )
        },
        sections
      })
    )
  }
}

const linked = (history: History, state: State, id: Id) => ({
  id: TicketId.make(id),
  title: "Ticket",
  status: TicketStatus.make(history.statuses[id]),
  archivedAt: state.archived.has(id) ? ARCHIVED : null
})

type Observe = (checkpoint: string, value: unknown) => void

const observeList = async (history: History, observe: Observe) => {
  await serve(history)
  const { backlog, backlogRequest, backlogTicketUpdates } =
    await import("../apps/frontend/src/features/tickets/atoms/backlog")
  const { statusesFor, statusesRequest } =
    await import("../apps/frontend/src/features/projects/atoms/projectStatuses")
  const req = backlogRequest("acme", "web", {
    sort: { key: "id", dir: "asc" },
    ...(history.view === "notBlocked" ? { blocked: false } : {})
  })
  const registry = AtomRegistry.make()
  try {
    const view = backlog(req)
    registry.mount(view)
    if (history.statusesLoaded) {
      const statuses = statusesFor(statusesRequest("acme", "web"))
      registry.mount(statuses)
      await vi.waitFor(() => {
        if (!AsyncResult.isSuccess(registry.get(statuses)))
          throw new Error("statuses not loaded")
      })
    }
    await vi.waitFor(() => {
      if (!AsyncResult.isSuccess(registry.get(view)))
        throw new Error("list not loaded")
    })
    const actions = backlogTicketUpdates(req)
    statesAfter(history).forEach((state, index) => {
      const step = history.steps[index]
      if (step === undefined) return
      if (step.kind === "mark")
        void actions.mark(registry, {
          kind: step.relation,
          source: linked(history, state, step.source),
          target: linked(history, state, step.target)
        })
      else if (step.kind === "delete")
        void actions.remove(registry, {
          kind: "delete",
          tickets: [TicketId.make(step.ticket)]
        })
      else
        void actions.remove(registry, {
          kind: "archive",
          tickets: [TicketId.make(step.ticket)],
          ...(step.duplicateOf === null
            ? {}
            : { duplicateOf: TicketId.make(step.duplicateOf) })
        })
    })
    const result = registry.get(view)
    if (!AsyncResult.isSuccess(result)) throw new Error("list failed")
    observe(
      "rows",
      Object.values(result.value.sections)
        .flatMap((section) => section.items.map((row) => row.ticket))
        .map((ticket) => ({
          id: ticket.id,
          openBlockerCount: ticket.openBlockerCount ?? 0,
          openBlockingCount: ticket.openBlockingCount ?? 0,
          relatedCount: ticket.relatedCount ?? 0,
          duplicateCount: ticket.duplicateCount ?? 0
        }))
        .toSorted((a, b) => a.id.localeCompare(b.id))
    )
  } finally {
    registry.dispose()
  }
}

const LAW = "D1 row counts equal the server's over known links"

oracleProperty({
  id: "row-relation-counts",
  law: {
    statement:
      "After any series of marks, archives and deletes that the server accepts, every row the list shows has the counts the server's index computes over the links the list knows (those it loaded, and every link a mark adds except a blocker link while the statuses are not loaded); the list drops removed rows and, in the not-blocked view, rows it counts as newly blocked, and keeps every other row it first showed.",
    authority:
      "Decisions by Luuk Munneke (GitHub Atchferox), 2026-12-04: law D1; the list guesses only what it knows; list rows carry their links. Counts as defined by packages/server-core/src/tickets/TicketIndex.ts (openBlockerCountOf, relatedCountOf, directedCountOf).",
    limits:
      "Writes never fail, so rollback is not judged. Unmark, status changes and sub-tickets are not generated. The backlog is the only list driven."
  },
  owns: [
    "apps/frontend/src/features/tickets/atoms/markRowRelation.ts#ticketRowActions",
    "apps/frontend/src/features/tickets/atoms/backlog.ts#backlogTicketUpdates",
    "apps/frontend/src/features/tickets/lib/ticketPatch.ts#applyTicketPatch"
  ],
  histories: {
    arbitrary,
    states: [...states],
    runs: 100,
    fixedSeeds: [1],
    constructed
  },
  reached: (history) => reached(normalized(history)),
  model: (history) => expectedRows(normalized(history)),
  driver: async (history, observe) => {
    try {
      await observeList(normalized(history), observe)
    } catch (error) {
      observe("error", String(error))
    }
  },
  check: (_history, observations, expected) => {
    const error = observations.find((o) => o.checkpoint === "error")
    if (error !== undefined)
      return violation("error", `production threw ${String(error.value)}`, LAW)
    return (
      differs(
        "rows",
        LAW,
        observations.find((o) => o.checkpoint === "rows")?.value,
        expected
      ) ?? pass
    )
  },
  calibrations: [
    {
      name: "a list that counts one blocker too many",
      law: LAW,
      history: { constructed: "a new blocker" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "rows" && Array.isArray(o.value)
            ? {
                ...o,
                value: o.value.map((row, index) =>
                  index === 0 && typeof row === "object" && row !== null
                    ? { ...row, openBlockerCount: 9 }
                    : row
                )
              }
            : o
        )
    }
  ]
})
