/*
This oracle owns the promise that the sprint view's numbers, guessed the
moment rows are edited, dragged to another sprint, archived or deleted, are
the numbers the server will send, and that they stay right when the writes
answer and the view refetches. Each sprint section shows a count, the rows,
and an estimate summary; the view shows a total and counts per status.
`updateSprintSectionsTicket`, `bulkUpdateSprintSectionsTickets`,
`bulkMoveSprintSectionsTickets` and `sprintSectionsTicketUpdates` change all
of them before the server answers.

```ts
// view filtered to type: chore; G-1 holds T-1 (chore, 5 pts) and T-2 (bug, 3 pts)
G-1 // → count 1, rows [T-1], estimate committed 8: the estimate is the whole sprint
edit(T-1, { type: "bug" }) // → G-1 count 0, rows [], estimate committed 8
move(T-1, G-2) in a view filtered to G-1 // → G-1 count 1, rows [T-2], estimate 3
```

Why can the guess be wrong? The filter decides which rows a section shows
and counts, but not its estimate, so an edit that hides a row changes one
and not the other. And a sprint filter hides whole sections, so a row can
move to a sprint the view does not show.

Laws B1, B2 and B3, adopted by Luuk Munneke (GitHub Atchferox),
2026-12-04, with his decisions the same day that a sprint's estimate is the
whole sprint, whatever the filter; that an edit to a ticket the view does
not hold leaves the view as it was until the refetch; and that a quick
created row shows at the top of its section, newest first, until it
answers.

B1: after any series of edits (status, type, estimate, sprint), bulk edits,
dragged selections, archives, deletes and quick creates on rows and
sections the view shows, each section the view shows has the rows, in id
order after any quick created rows, and the count the server
would return for the edited tickets: the non-archived tickets in that
sprint (or in no sprint, for the unscheduled section) that match the view's
filters. This holds while the writes are open, once they answer, and after
the view refetches.

B2: each sprint section's estimate is the summary of every non-archived
ticket in that sprint, whatever the view's filters, in the project's unit:
for points, the points committed, in a started status and in a finished
status; for t-shirt sizes, the tickets of each size; and for both, the
number without an estimate in that unit. The unscheduled section has none.

B3: the view's total is the sum of the section counts; its counts per
status count the same tickets with the status filter left out.

How the oracle knows. The model keeps every ticket, the ones the filters
hide too, and builds the sections the way `TicketQueries.sprintSections`
does: the sections are the sprints the sprint filter names, or every open
sprint and the unscheduled section; counts and rows follow the filters;
estimates follow `ticketIndex.sprintTickets`, which takes no filter. The
driver loads the real sprint view against a stubbed server that serves
that snapshot and holds every write open, runs each step through the real
mutations, and records the view after each step. When the history says so,
the server then answers every write with the edited tickets, the view is
recorded again, and the server serves its new snapshot to the refetch.

Limits. Writes never fail, so rollback is not judged. Every row is on the
first page: paging is not generated. Assignee, tag and search filters and
sub-tickets are not generated. Quick creates never answer, and created
rows are not edited. The server always sends an order key.
*/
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

const IDS = ["T-1", "T-2", "T-3", "T-4"] as const
type Id = (typeof IDS)[number]
const SPRINTS = ["G-1", "G-2"] as const
type Sprint = (typeof SPRINTS)[number] | null
const TYPES = ["chore", "bug"] as const
type Type = (typeof TYPES)[number]
const STATUSES = ["todo", "doing", "done"] as const
type Status = (typeof STATUSES)[number]
const PHASES = {
  todo: "unstarted",
  doing: "started",
  done: "finished"
} as const satisfies Record<Status, string>
const SIZES = ["XS", "S", "M", "L", "XL"] as const
// Points are numbers, t-shirt sizes strings.
const ESTIMATES = [null, 1, 3, 5, "S", "M"] as const
type Estimate = (typeof ESTIMATES)[number]
type Unit = "points" | "tshirt"

type Ticket = Readonly<{
  sprint: Sprint
  type: Type
  status: Status
  estimate: Estimate
  blockedBy: Id | null
}>
type Patch =
  | Readonly<{ status: Status }>
  | Readonly<{ type: Type }>
  | Readonly<{ estimate: Estimate }>
  | Readonly<{ sprint: Sprint }>
type Step =
  | Readonly<{ kind: "edit"; ticket: Id; patch: Patch }>
  | Readonly<{ kind: "bulk"; tickets: ReadonlyArray<Id>; patch: Patch }>
  | Readonly<{ kind: "drop"; tickets: ReadonlyArray<Id>; sprint: Sprint }>
  | Readonly<{ kind: "archive"; ticket: Id }>
  | Readonly<{ kind: "delete"; ticket: Id }>
  | Readonly<{ kind: "create"; sprint: Sprint; type: Type; status: Status }>

// A view shows one type or every type, the open statuses or every status,
// and one sprint or every open sprint with the unscheduled section.
type View = Readonly<{
  type: "chore" | null
  status: "open" | null
  sprint: "G-1" | null
}>
const OPEN: ReadonlyArray<Status> = ["todo", "doing"]

type History = Readonly<{
  unit: Unit
  view: View
  tickets: Readonly<Record<Id, Ticket>>
  steps: ReadonlyArray<Step>
  answer: boolean
}>

type State = Readonly<{
  tickets: Readonly<Record<Id, Ticket>>
  removed: ReadonlySet<Id>
  created: ReadonlyArray<Ticket>
}>

const touched = (step: Step): ReadonlyArray<Id> =>
  step.kind === "create"
    ? []
    : step.kind === "bulk" || step.kind === "drop"
      ? step.tickets
      : [step.ticket]

const matches = (view: View, ticket: Ticket, withStatus: boolean) =>
  (view.type === null || view.type === ticket.type) &&
  (!withStatus || view.status === null || OPEN.includes(ticket.status))

const sectionKeys = (view: View): ReadonlyArray<Sprint> =>
  view.sprint === null ? [...SPRINTS, null] : [view.sprint]

const active = (unit: Unit, estimate: Estimate) =>
  estimate !== null &&
  (unit === "points"
    ? typeof estimate === "number"
    : typeof estimate === "string")

const estimateOf = (unit: Unit, tickets: ReadonlyArray<Ticket>) => {
  const unestimated = tickets.filter((t) => !active(unit, t.estimate)).length
  if (unit === "tshirt")
    return {
      unit,
      sizes: Object.fromEntries(
        SIZES.map((size) => [
          size,
          tickets.filter((t) => t.estimate === size).length
        ])
      ),
      unestimated
    }
  const sum = (keep: (ticket: Ticket) => boolean) =>
    tickets.reduce(
      (total, t) =>
        total + (typeof t.estimate === "number" && keep(t) ? t.estimate : 0),
      0
    )
  return {
    unit,
    committed: sum(() => true),
    started: sum((t) => PHASES[t.status] === "started"),
    done: sum((t) => PHASES[t.status] === "finished"),
    unestimated
  }
}

// A created ticket is a row named "new" at the top of its section, newest
// first, until its write answers.
const serverView = (history: History, state: State) => {
  const { view } = history
  const entries = [
    ...state.created
      .map((ticket) => ({ id: "new" as const, ticket }))
      .toReversed(),
    ...IDS.filter((id) => !state.removed.has(id)).map((id) => ({
      id,
      ticket: state.tickets[id]
    }))
  ]
  const sections = sectionKeys(view).map((key) => {
    const members = entries.filter((entry) => entry.ticket.sprint === key)
    const rows = members
      .filter((entry) => matches(view, entry.ticket, true))
      .map((entry) => entry.id)
    return {
      key: key ?? "unscheduled",
      count: rows.length,
      rows,
      estimates:
        key === null
          ? null
          : estimateOf(
              history.unit,
              members.map((entry) => entry.ticket)
            )
    }
  })
  const counted = entries.filter(
    (entry) =>
      sectionKeys(view).includes(entry.ticket.sprint) &&
      matches(view, entry.ticket, false)
  )
  const byStatus: Record<string, number> = {}
  for (const { ticket } of counted)
    byStatus[ticket.status] = (byStatus[ticket.status] ?? 0) + 1
  return {
    total: sections.reduce((sum, section) => sum + section.count, 0),
    counts: { total: counted.length, byStatus },
    sections
  }
}

const shownIds = (history: History, state: State) =>
  serverView(history, state).sections.flatMap((section) => section.rows)

const applyStep = (state: State, step: Step) => {
  if (step.kind === "create")
    return {
      ...state,
      created: [
        ...state.created,
        {
          sprint: step.sprint,
          type: step.type,
          status: step.status,
          estimate: null,
          blockedBy: null
        }
      ]
    }
  if (step.kind === "archive" || step.kind === "delete")
    return { ...state, removed: new Set([...state.removed, step.ticket]) }
  const patch = step.kind === "drop" ? { sprint: step.sprint } : step.patch
  const tickets = { ...state.tickets }
  for (const id of touched(step)) tickets[id] = { ...tickets[id], ...patch }
  return { ...state, tickets }
}

const initialState = (history: History) => ({
  tickets: history.tickets,
  removed: new Set<Id>(),
  created: []
})

// The user acts on rows the view shows, creates tickets in sections the
// view shows, and a ticket is not blocked by itself; every reader drops the
// rest first. The last step may edit a ticket the view does not hold, as an
// edit sent from elsewhere would. Writes for created tickets never answer.
const normalized = (history: History) => {
  const tickets = { ...history.tickets }
  for (const id of IDS)
    if (tickets[id].blockedBy === id)
      tickets[id] = { ...tickets[id], blockedBy: null }
  const clean = { ...history, tickets }
  let state: State = initialState(clean)
  const steps: Array<Step> = []
  for (const [index, step] of history.steps.entries()) {
    if (step.kind === "create") {
      if (history.answer || !sectionKeys(clean.view).includes(step.sprint))
        continue
      steps.push(step)
      state = applyStep(state, step)
      continue
    }
    const shown = shownIds(clean, state)
    const ids = [...new Set(touched(step))].filter((id) => shown.includes(id))
    if (
      ids.length === 0 &&
      step.kind === "edit" &&
      index === history.steps.length - 1 &&
      !state.removed.has(step.ticket)
    ) {
      steps.push(step)
      state = applyStep(state, step)
      continue
    }
    if (ids.length === 0) continue
    const kept =
      step.kind === "bulk" || step.kind === "drop"
        ? { ...step, tickets: ids }
        : step
    steps.push(kept)
    state = applyStep(state, kept)
  }
  return { ...clean, steps }
}

const statesAfter = (history: History) => {
  const states: Array<State> = [initialState(history)]
  for (const step of history.steps)
    states.push(applyStep(states[states.length - 1], step))
  return states
}

// An edit to a ticket the view does not hold leaves the view as it was
// until the refetch.
const blind = (history: History, state: State, step: Step) =>
  step.kind === "edit" && !shownIds(history, state).includes(step.ticket)

const expected = (history: History) => {
  const states = statesAfter(history)
  const views = [serverView(history, states[0])]
  history.steps.forEach((step, index) =>
    views.push(
      blind(history, states[index], step)
        ? views[index]
        : serverView(history, states[index + 1])
    )
  )
  return history.answer
    ? [...views, serverView(history, states[states.length - 1])]
    : views
}

const ticket = fc.record({
  sprint: fc.constantFrom(...SPRINTS, null),
  type: fc.constantFrom(...TYPES),
  status: fc.constantFrom(...STATUSES),
  estimate: fc.constantFrom(...ESTIMATES),
  blockedBy: fc.constantFrom(null, ...IDS)
})

const patch = fc.oneof(
  fc.record({ status: fc.constantFrom(...STATUSES) }),
  fc.record({ type: fc.constantFrom(...TYPES) }),
  fc.record({ estimate: fc.constantFrom(...ESTIMATES) }),
  fc.record({ sprint: fc.constantFrom(...SPRINTS, null) })
)

const selection = fc.array(fc.constantFrom(...IDS), {
  minLength: 1,
  maxLength: 3
})

const step = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("edit" as const),
      ticket: fc.constantFrom(...IDS),
      patch
    })
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("bulk" as const),
      tickets: selection,
      patch
    })
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("drop" as const),
      tickets: selection,
      sprint: fc.constantFrom(...SPRINTS, null)
    })
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("create" as const),
      sprint: fc.constantFrom(...SPRINTS, null),
      type: fc.constantFrom(...TYPES),
      status: fc.constantFrom(...STATUSES)
    })
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constantFrom("archive" as const, "delete" as const),
      ticket: fc.constantFrom(...IDS)
    })
  }
)

const arbitrary = fc.record({
  unit: fc.constantFrom("points" as const, "tshirt" as const),
  view: fc.record({
    type: fc.constantFrom(null, "chore" as const),
    status: fc.constantFrom(null, "open" as const),
    sprint: fc.constantFrom(null, "G-1" as const)
  }),
  tickets: fc.record({
    "T-1": ticket,
    "T-2": ticket,
    "T-3": ticket,
    "T-4": ticket
  }),
  steps: fc.array(step, { minLength: 1, maxLength: 5 }),
  answer: fc.boolean()
})

const states = [
  "a row the filter hides",
  "a move to a sprint the view does not show",
  "a move between two shown sections",
  "an estimate change",
  "a status change",
  "a removed row",
  "a row linked to a removed ticket",
  "two edits on one row before either answers",
  "a bulk edit",
  "a dragged selection",
  "a t-shirt sprint",
  "writes that answer",
  "an edit to a row the view does not hold",
  "a quick create",
  "a quick create the filter hides"
] as const

const reached = (history: History) => {
  const server = statesAfter(history)
  const found: Array<(typeof states)[number]> = []
  if (history.unit === "tshirt") found.push("a t-shirt sprint")
  if (history.answer) found.push("writes that answer")
  history.steps.forEach((step, index) => {
    const before = server[index]
    const after = server[index + 1]
    const ids = touched(step)
    if (step.kind === "create") {
      found.push("a quick create")
      if (!matches(history.view, after.created[after.created.length - 1], true))
        found.push("a quick create the filter hides")
      return
    }
    if (blind(history, before, step))
      found.push("an edit to a row the view does not hold")
    if (
      history.steps
        .slice(0, index)
        .some((earlier) => touched(earlier).some((id) => ids.includes(id)))
    )
      found.push("two edits on one row before either answers")
    if (step.kind === "archive" || step.kind === "delete") {
      found.push("a removed row")
      if (
        IDS.some(
          (id) =>
            id !== step.ticket &&
            !before.removed.has(id) &&
            (before.tickets[id].blockedBy === step.ticket ||
              before.tickets[step.ticket].blockedBy === id)
        )
      )
        found.push("a row linked to a removed ticket")
      return
    }
    if (step.kind === "bulk") found.push("a bulk edit")
    if (step.kind === "drop") found.push("a dragged selection")
    const patch = step.kind === "drop" ? { sprint: step.sprint } : step.patch
    if ("sprint" in patch) {
      if (ids.some((id) => before.tickets[id].sprint !== patch.sprint))
        found.push(
          sectionKeys(history.view).includes(patch.sprint)
            ? "a move between two shown sections"
            : "a move to a sprint the view does not show"
        )
    } else if (ids.some((id) => !shownIds(history, after).includes(id)))
      found.push("a row the filter hides")
    if ("estimate" in patch) found.push("an estimate change")
    if ("status" in patch) found.push("a status change")
  })
  return [...new Set(found)]
}

const plain = {
  sprint: "G-1",
  type: "chore",
  status: "todo",
  estimate: null,
  blockedBy: null
} as const satisfies Ticket

const base = {
  unit: "points",
  view: { type: null, status: null, sprint: null },
  tickets: {
    "T-1": { ...plain, estimate: 5 },
    "T-2": { ...plain, type: "bug", estimate: 3 },
    "T-3": { ...plain, sprint: "G-2", estimate: 1 },
    "T-4": { ...plain, sprint: null }
  },
  steps: [],
  answer: false
} satisfies History

const constructed: ReadonlyArray<ConstructedHistory<History>> = [
  {
    name: "a row the type filter hides",
    enters: ["a row the filter hides"],
    build: () => ({
      ...base,
      view: { ...base.view, type: "chore" },
      steps: [{ kind: "edit", ticket: "T-1", patch: { type: "bug" } }]
    })
  },
  {
    name: "a row the status filter hides",
    enters: ["a row the filter hides", "a status change"],
    build: () => ({
      ...base,
      view: { ...base.view, status: "open" },
      steps: [{ kind: "edit", ticket: "T-1", patch: { status: "done" } }]
    })
  },
  {
    name: "a move out of a sprint-filtered view",
    enters: ["a move to a sprint the view does not show"],
    build: () => ({
      ...base,
      view: { ...base.view, sprint: "G-1" },
      steps: [{ kind: "edit", ticket: "T-1", patch: { sprint: "G-2" } }]
    })
  },
  {
    name: "a move to the other sprint",
    enters: ["a move between two shown sections"],
    build: () => ({
      ...base,
      steps: [{ kind: "edit", ticket: "T-1", patch: { sprint: "G-2" } }]
    })
  },
  {
    name: "a move to the backlog",
    enters: ["a move between two shown sections"],
    build: () => ({
      ...base,
      steps: [{ kind: "edit", ticket: "T-1", patch: { sprint: null } }]
    })
  },
  {
    name: "an estimate and a status change on one row",
    enters: [
      "an estimate change",
      "a status change",
      "two edits on one row before either answers"
    ],
    build: () => ({
      ...base,
      steps: [
        { kind: "edit", ticket: "T-2", patch: { estimate: 5 } },
        { kind: "edit", ticket: "T-2", patch: { status: "doing" } }
      ]
    })
  },
  {
    name: "an estimated row archived",
    enters: ["a removed row"],
    build: () => ({
      ...base,
      steps: [{ kind: "archive", ticket: "T-1" }]
    })
  },
  {
    name: "a row deleted in a filtered view",
    enters: ["a removed row"],
    build: () => ({
      ...base,
      view: { ...base.view, type: "chore" },
      steps: [{ kind: "delete", ticket: "T-1" }]
    })
  },
  {
    name: "a blocker archived",
    enters: ["a removed row", "a row linked to a removed ticket"],
    build: () => ({
      ...base,
      tickets: { ...base.tickets, "T-1": { ...plain, blockedBy: "T-2" } },
      steps: [{ kind: "archive", ticket: "T-2" }]
    })
  },
  {
    name: "a bulk status change",
    enters: ["a bulk edit", "a status change"],
    build: () => ({
      ...base,
      steps: [
        { kind: "bulk", tickets: ["T-1", "T-2"], patch: { status: "done" } }
      ]
    })
  },
  {
    name: "a selection dragged to the other sprint",
    enters: ["a dragged selection", "a move between two shown sections"],
    build: () => ({
      ...base,
      steps: [{ kind: "drop", tickets: ["T-1", "T-2"], sprint: "G-2" }]
    })
  },
  {
    name: "a t-shirt size changed",
    enters: ["a t-shirt sprint", "an estimate change"],
    build: () => ({
      ...base,
      unit: "tshirt",
      tickets: { ...base.tickets, "T-1": { ...plain, estimate: "S" } },
      steps: [{ kind: "edit", ticket: "T-1", patch: { estimate: "M" } }]
    })
  },
  {
    name: "an estimate edited on a row the filter hides",
    enters: ["an edit to a row the view does not hold", "an estimate change"],
    build: () => ({
      ...base,
      view: { ...base.view, type: "chore" },
      steps: [{ kind: "edit", ticket: "T-2", patch: { estimate: 1 } }]
    })
  },
  {
    name: "a quick create in a sprint",
    enters: ["a quick create"],
    build: () => ({
      ...base,
      steps: [{ kind: "create", sprint: "G-1", type: "chore", status: "todo" }]
    })
  },
  {
    name: "a quick create the status filter hides",
    enters: ["a quick create", "a quick create the filter hides"],
    build: () => ({
      ...base,
      view: { ...base.view, status: "open" },
      steps: [{ kind: "create", sprint: "G-1", type: "chore", status: "done" }]
    })
  },
  {
    name: "a quick create the type filter hides",
    enters: ["a quick create", "a quick create the filter hides"],
    build: () => ({
      ...base,
      view: { ...base.view, type: "chore" },
      steps: [{ kind: "create", sprint: "G-1", type: "bug", status: "todo" }]
    })
  },
  {
    name: "an edit that answers and refetches",
    enters: ["writes that answer", "a move between two shown sections"],
    build: () => ({
      ...base,
      answer: true,
      steps: [{ kind: "edit", ticket: "T-1", patch: { sprint: "G-2" } }]
    })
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

const pathOf = (input: RequestInfo | URL) =>
  new URL(
    input instanceof Request ? input.url : String(input),
    "http://localhost"
  ).pathname

const CREATED = "2026-01-01T00:00:00.000Z"

type Write = Readonly<{
  path: string
  answer: (response: Response) => void
}>

// The stubbed server: it serves the snapshot of `state()` and holds every
// write until `writes` are answered by the driver.
const serve = async (history: History) => {
  const shared = await import("@pp/shared")
  const { makeTicket, makeTicketDetail } =
    await import("@pp/shared/tickets/testing")
  const Schema = await import("effect/Schema")
  const encode = Schema.encodeSync(shared.Ticket)
  const encodeDetail = Schema.encodeSync(shared.TicketDetail)
  const groupId = Schema.decodeSync(shared.GroupId)
  const fields = (state: State, id: Id) => {
    const t = state.tickets[id]
    const linked = (ids: ReadonlyArray<Id>) =>
      ids
        .filter((other) => !state.removed.has(other))
        .map((other) => ({ id: shared.TicketId.make(other), open: true }))
    const blocking = IDS.filter(
      (other) => state.tickets[other].blockedBy === id
    )
    return {
      id: shared.TicketId.make(id),
      type: shared.TypeKey.make(t.type),
      status: shared.TicketStatus.make(t.status),
      estimate:
        t.estimate === null
          ? null
          : typeof t.estimate === "number"
            ? ({ unit: "points", value: t.estimate } as const)
            : ({ unit: "tshirt", value: t.estimate } as const),
      links: {
        blockedBy: linked(t.blockedBy === null ? [] : [t.blockedBy]),
        blocking: linked(blocking),
        related: []
      }
    }
  }
  const row = (state: State, id: Id) => ({
    ticket: encode(makeTicket(fields(state, id))),
    orderKey: `${shared.padNumericIdSort(id) ?? id}\u0000${id}`
  })
  const snapshot = (state: State) => {
    const view = serverView(history, state)
    return {
      total: view.total,
      counts: view.counts,
      sections: view.sections.map((section) => ({
        key: section.key === "unscheduled" ? section.key : groupId(section.key),
        count: section.count,
        estimates: section.estimates,
        page: {
          items: section.rows.flatMap((id) =>
            id === "new" ? [] : [row(state, id)]
          ),
          nextCursor: null
        }
      }))
    }
  }
  const statuses = STATUSES.map((slug, index) => ({
    slug,
    label: slug,
    icon: "Circle",
    color: "#a3a3a3",
    phase: PHASES[slug],
    orderKey: `a${index}`,
    description: null,
    createdBy: "user-1",
    createdAt: CREATED
  }))
  const writes: Array<Write> = []
  let answered = 0
  let current: State = initialState(history)
  server = (input, init) => {
    const path = pathOf(input)
    if (init?.method !== undefined && init.method !== "GET")
      return new Promise<Response>((answer) => writes.push({ path, answer }))
    if (path.endsWith("/sprint-sections"))
      return Promise.resolve(Response.json(snapshot(current)))
    if (path.endsWith("/statuses"))
      return Promise.resolve(Response.json(statuses))
    if (/\/projects\/[^/]+$/.test(path))
      return Promise.resolve(Response.json({ estimation: history.unit }))
    return Promise.resolve(Response.json({}))
  }
  return {
    open: () => writes.length,
    answered: () => answered,
    // Answers each open write with the tickets as the server holds them
    // after every step, and serves that snapshot from then on.
    answerAll: (final: State) => {
      current = final
      answered += writes.length
      for (const write of writes.splice(0)) {
        const id = IDS.find((each) => write.path.endsWith(`/tickets/${each}`))
        if (id !== undefined)
          write.answer(
            Response.json({
              ticket: encodeDetail(makeTicketDetail(fields(final, id))),
              orderKey: row(final, id).orderKey
            })
          )
        else if (write.path.endsWith("/tickets/bulk"))
          write.answer(
            Response.json({
              tickets: IDS.filter((each) => !final.removed.has(each)).map(
                (each) => row(final, each).ticket
              ),
              sprint: null
            })
          )
        else
          write.answer(
            Response.json({
              tickets: IDS.filter((each) => final.removed.has(each))
            })
          )
      }
    }
  }
}

type Observe = (checkpoint: string, value: unknown) => void

// Each history gets its own project: atom families keep their write queues
// per request, and a write left open must not hold up the next history.
let histories = 0

const observeView = async (history: History, observe: Observe) => {
  const stub = await serve(history)
  const project = `project-${histories++}`
  const { GroupId, TicketId, TicketStatus, TypeKey, sprintSectionKey } =
    await import("@pp/shared")
  const Schema = await import("effect/Schema")
  const groupId = Schema.decodeSync(GroupId)
  const sprints =
    await import("../apps/frontend/src/features/tickets/atoms/sprintSections")
  const { statusesFor, statusesRequest } =
    await import("../apps/frontend/src/features/projects/atoms/projectStatuses")
  const req = sprints.sprintSectionsRequest("org", project, {
    sort: { key: "id", dir: "asc" },
    ...(history.view.type === null
      ? {}
      : { type: [TypeKey.make(history.view.type)] }),
    ...(history.view.status === null
      ? {}
      : { status: OPEN.map((status) => TicketStatus.make(status)) }),
    ...(history.view.sprint === null
      ? {}
      : { groupId: [groupId(history.view.sprint)] })
  })
  const registry = AtomRegistry.make()
  try {
    const view = sprints.sprintSections(req)
    const statuses = statusesFor(statusesRequest("org", project))
    registry.mount(view)
    registry.mount(statuses)
    await vi.waitFor(() => {
      if (!AsyncResult.isSuccess(registry.get(statuses)))
        throw new Error("statuses not loaded")
      if (!AsyncResult.isSuccess(registry.get(view)))
        throw new Error("view not loaded")
    })
    const read = () => {
      const result = registry.get(view)
      if (!AsyncResult.isSuccess(result)) throw new Error("view failed")
      return {
        waiting: result.waiting,
        value: {
          total: result.value.total,
          counts: {
            total: result.value.counts.total,
            byStatus: Object.fromEntries(
              Object.entries(result.value.counts.byStatus).filter(
                ([, count]) => count !== 0
              )
            )
          },
          sections: result.value.sections.map((section) => ({
            key: section.key,
            count: section.count,
            rows: section.page.items.map((row) =>
              row.pending ? "new" : row.ticket.id
            ),
            estimates: section.estimates
          }))
        }
      }
    }
    const estimate = (value: Estimate) =>
      value === null
        ? null
        : typeof value === "number"
          ? { unit: "points" as const, value }
          : { unit: "tshirt" as const, value }
    const edit = (p: Patch) =>
      "sprint" in p
        ? { sprint: p.sprint === null ? null : groupId(p.sprint) }
        : "type" in p
          ? { type: TypeKey.make(p.type) }
          : "status" in p
            ? { status: TicketStatus.make(p.status) }
            : { estimate: estimate(p.estimate) }
    observe("step 0", read().value)
    const updates = sprints.sprintSectionsTicketUpdates(req)
    const bulk = sprints.bulkUpdateSprintSectionsTickets(req)
    const drop = sprints.bulkMoveSprintSectionsTickets(req)
    registry.mount(bulk)
    registry.mount(drop)
    history.steps.forEach((step, index) => {
      if (step.kind === "edit") {
        const mutation = sprints.updateSprintSectionsTicket({
          req,
          id: TicketId.make(step.ticket)
        })
        registry.mount(mutation)
        registry.set(mutation, edit(step.patch))
      } else if (step.kind === "create") {
        const mutation = sprints.quickCreateSprintSectionsTicket({
          req,
          key: sprintSectionKey(
            step.sprint === null ? null : groupId(step.sprint)
          )
        })
        registry.mount(mutation)
        registry.set(mutation, {
          payload: {
            title: "new",
            type: TypeKey.make(step.type),
            status: TicketStatus.make(step.status)
          },
          ...(step.sprint === null ? {} : { sprint: groupId(step.sprint) }),
          prediction: {
            clientId: `created-${index}`,
            createdBy: "user-1",
            projectPrefix: "T",
            estimation: history.unit
          }
        })
      } else if (step.kind === "bulk")
        registry.set(bulk, {
          tickets: step.tickets.map((id) => TicketId.make(id)),
          patch: edit(step.patch)
        })
      else if (step.kind === "drop")
        registry.set(drop, {
          tickets: step.tickets.map((id) => TicketId.make(id)),
          edit: edit({ sprint: step.sprint }),
          position: null
        })
      else
        void updates.remove(registry, {
          kind: step.kind,
          tickets: [TicketId.make(step.ticket)]
        })
      observe(`step ${index + 1}`, read().value)
    })
    if (!history.answer) return
    const all = statesAfter(history)
    await vi.waitFor(
      () => {
        stub.answerAll(all[all.length - 1])
        if (history.steps.length > 0 && stub.answered() === 0)
          throw new Error("writes not sent")
        if (stub.open() > 0 || read().waiting)
          throw new Error("writes or refetch still open")
      },
      { timeout: 5000 }
    )
    observe("settled", read().value)
  } finally {
    registry.dispose()
  }
}

const LAW = "B1-B3 sprint view numbers equal the server's"

const checkpoints = (history: History) => [
  ...Array.from({ length: history.steps.length + 1 }, (_, i) => `step ${i}`),
  ...(history.answer ? ["settled"] : [])
]

oracleProperty({
  id: "sprint-section-totals",
  law: {
    statement:
      "After any series of edits (status, type, estimate, sprint), bulk edits, dragged selections, archives, deletes and quick creates on rows and sections the sprint view shows (an edit to a ticket the view does not hold leaves it unchanged until the refetch), each shown section has the rows, count and estimate the server would return (rows and counts follow the filters; a sprint's estimate covers every non-archived ticket in it, in the project's unit), and the view's total and per-status counts are the server's, while the writes are open, once they answer, and after the refetch.",
    authority:
      "Laws B1-B3, adopted by Luuk Munneke (GitHub Atchferox), 2026-12-04, with his decisions that a sprint's estimate is the whole sprint whatever the filter, that an edit to a ticket the view does not hold leaves it unchanged until the refetch, and that quick created rows show newest first at the top of their section. Server behaviour: packages/server-core/src/tickets/TicketQueries.ts (sprintSections) and TicketIndex.ts (querySections counts without the status filter; sprintTickets).",
    limits:
      "Writes never fail, so rollback is not judged. One page per section. No assignee, tag or search filters or sub-tickets. Quick creates never answer, and created rows are not edited."
  },
  owns: [
    "apps/frontend/src/features/tickets/atoms/sprintSections.ts#updateSprintSectionsTicket",
    "apps/frontend/src/features/tickets/atoms/sprintSections.ts#sprintSectionsTicketUpdates",
    "apps/frontend/src/features/tickets/atoms/sprintSections.ts#bulkUpdateSprintSectionsTickets",
    "apps/frontend/src/features/tickets/atoms/sprintSections.ts#bulkMoveSprintSectionsTickets",
    "apps/frontend/src/features/tickets/atoms/sprintSections.ts#patchRow",
    "apps/frontend/src/features/tickets/atoms/sprintSections.ts#replaceRow",
    "apps/frontend/src/features/tickets/atoms/sprintSections.ts#moveSprintRow",
    "apps/frontend/src/features/tickets/atoms/sprintSections.ts#shiftEstimates",
    "apps/frontend/src/features/tickets/atoms/sprintSections.ts#shift",
    "apps/frontend/src/features/tickets/atoms/sprintSections.ts#quickCreateSprintSectionsTicket",
    "apps/frontend/src/features/tickets/atoms/sprintSections.ts#insertCreated",
    "apps/frontend/src/features/tickets/lib/deletedTickets.ts#removeFromSections"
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
      await observeView(normalized(history), observe)
    } catch (error) {
      observe("error", String(error))
    }
  },
  check: (history, observations, model) => {
    const error = observations.find((o) => o.checkpoint === "error")
    if (error !== undefined)
      return violation("error", `production threw ${String(error.value)}`, LAW)
    for (const [index, checkpoint] of checkpoints(
      normalized(history)
    ).entries()) {
      const found = differs(
        checkpoint,
        LAW,
        observations.find((o) => o.checkpoint === checkpoint)?.value,
        model[index]
      )
      if (found !== undefined) return found
    }
    return pass
  },
  calibrations: [
    {
      name: "a view whose first section counts one row too many",
      law: LAW,
      history: { constructed: "a move to the other sprint" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "step 1" &&
          typeof o.value === "object" &&
          o.value !== null &&
          "sections" in o.value &&
          Array.isArray(o.value.sections)
            ? {
                ...o,
                value: {
                  ...o.value,
                  sections: o.value.sections.map(
                    (section: { count: number }, i: number) =>
                      i === 0
                        ? { ...section, count: section.count + 1 }
                        : section
                  )
                }
              }
            : o
        )
    }
  ]
})
