import {
  type ConstructedHistory,
  differs,
  oracleProperty,
  pass,
  violation
} from "@tanstack/oracles"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Schema from "effect/Schema"
import {
  array,
  boolean,
  constant,
  constantFrom,
  oneof,
  record
} from "fast-check"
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
const POINTS = [1, 3, 5] as const
const ESTIMATES = [null, ...POINTS, "S", "M"] as const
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

const NONE: ReadonlyArray<Id> = []

const touched = (step: Step) =>
  step.kind === "create"
    ? NONE
    : step.kind === "bulk" || step.kind === "drop"
      ? step.tickets
      : [step.ticket]

const matches = (view: View, ticket: Ticket, withStatus: boolean) =>
  (view.type === null || view.type === ticket.type) &&
  (!withStatus || view.status === null || OPEN.includes(ticket.status))

const sectionKeys = (view: View) => {
  const keys: ReadonlyArray<Sprint> =
    view.sprint === null ? [...SPRINTS, null] : [view.sprint]
  return keys
}

const isPoints = (estimate: Estimate): estimate is (typeof POINTS)[number] =>
  POINTS.some((points) => points === estimate)

const isSize = (estimate: Estimate): estimate is Extract<Estimate, string> =>
  SIZES.some((size) => size === estimate)

const active = (unit: Unit, estimate: Estimate) =>
  unit === "points" ? isPoints(estimate) : isSize(estimate)

const encodeEstimate = (value: Estimate) =>
  value === null
    ? null
    : isPoints(value)
      ? { unit: "points" as const, value }
      : { unit: "tshirt" as const, value }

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
      (total, t) => total + (isPoints(t.estimate) && keep(t) ? t.estimate : 0),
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

const serverView = (history: History, state: State) => {
  const { view } = history
  const entries = [
    ...state.created
      .map((ticket) => ({ id: "new" as const, ticket }))
      .toReversed(),
    ...IDS.flatMap((id) =>
      state.removed.has(id) ? [] : [{ id, ticket: state.tickets[id] }]
    )
  ]
  const sections = sectionKeys(view).map((key) => {
    const members = entries.filter((entry) => entry.ticket.sprint === key)
    const rows = members.flatMap((entry) =>
      matches(view, entry.ticket, true) ? [entry.id] : []
    )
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

const ticket = record({
  sprint: constantFrom(...SPRINTS, null),
  type: constantFrom(...TYPES),
  status: constantFrom(...STATUSES),
  estimate: constantFrom(...ESTIMATES),
  blockedBy: constantFrom(null, ...IDS)
})

const patch = oneof(
  record({ status: constantFrom(...STATUSES) }),
  record({ type: constantFrom(...TYPES) }),
  record({ estimate: constantFrom(...ESTIMATES) }),
  record({ sprint: constantFrom(...SPRINTS, null) })
)

const selection = array(constantFrom(...IDS), {
  minLength: 1,
  maxLength: 3
})

const step = oneof(
  {
    weight: 4,
    arbitrary: record({
      kind: constant("edit" as const),
      ticket: constantFrom(...IDS),
      patch
    })
  },
  {
    weight: 1,
    arbitrary: record({
      kind: constant("bulk" as const),
      tickets: selection,
      patch
    })
  },
  {
    weight: 1,
    arbitrary: record({
      kind: constant("drop" as const),
      tickets: selection,
      sprint: constantFrom(...SPRINTS, null)
    })
  },
  {
    weight: 1,
    arbitrary: record({
      kind: constant("create" as const),
      sprint: constantFrom(...SPRINTS, null),
      type: constantFrom(...TYPES),
      status: constantFrom(...STATUSES)
    })
  },
  {
    weight: 1,
    arbitrary: record({
      kind: constantFrom("archive" as const, "delete" as const),
      ticket: constantFrom(...IDS)
    })
  }
)

const arbitrary = record({
  unit: constantFrom("points" as const, "tshirt" as const),
  view: record({
    type: constantFrom(null, "chore" as const),
    status: constantFrom(null, "open" as const),
    sprint: constantFrom(null, "G-1" as const)
  }),
  tickets: record({
    "T-1": ticket,
    "T-2": ticket,
    "T-3": ticket,
    "T-4": ticket
  }),
  steps: array(step, { minLength: 1, maxLength: 5 }),
  answer: boolean()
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
      ids.flatMap((other) =>
        state.removed.has(other)
          ? []
          : [{ id: shared.TicketId.make(other), open: true }]
      )
    const blocking = IDS.filter(
      (other) => state.tickets[other].blockedBy === id
    )
    return {
      id: shared.TicketId.make(id),
      type: shared.TypeKey.make(t.type),
      status: shared.TicketStatus.make(t.status),
      estimate: encodeEstimate(t.estimate),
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
              tickets: IDS.flatMap((each) =>
                final.removed.has(each) ? [] : [row(final, each).ticket]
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

let histories = 0

const observeView = async function* (history: History) {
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
  let query: Parameters<typeof sprints.sprintSectionsRequest>[2] = {
    sort: { key: "id", dir: "asc" }
  }
  if (history.view.type !== null)
    query = { ...query, type: [TypeKey.make(history.view.type)] }
  if (history.view.status !== null)
    query = {
      ...query,
      status: OPEN.map((status) => TicketStatus.make(status))
    }
  if (history.view.sprint !== null)
    query = { ...query, groupId: [groupId(history.view.sprint)] }
  const req = sprints.sprintSectionsRequest("org", project, query)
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
    const edit = (p: Patch) =>
      "sprint" in p
        ? { sprint: p.sprint === null ? null : groupId(p.sprint) }
        : "type" in p
          ? { type: TypeKey.make(p.type) }
          : "status" in p
            ? { status: TicketStatus.make(p.status) }
            : { estimate: encodeEstimate(p.estimate) }
    yield { checkpoint: "step 0", value: read().value }
    const updates = sprints.sprintSectionsTicketUpdates(req)
    const bulk = sprints.bulkUpdateSprintSectionsTickets(req)
    const drop = sprints.bulkMoveSprintSectionsTickets(req)
    registry.mount(bulk)
    registry.mount(drop)
    for (const [index, step] of history.steps.entries()) {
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
        const input = {
          payload: {
            title: "new",
            type: TypeKey.make(step.type),
            status: TicketStatus.make(step.status)
          },
          prediction: {
            clientId: `created-${index}`,
            createdBy: "user-1",
            projectPrefix: "T",
            estimation: history.unit
          }
        }
        registry.set(
          mutation,
          step.sprint === null
            ? input
            : { ...input, sprint: groupId(step.sprint) }
        )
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
      yield { checkpoint: `step ${index + 1}`, value: read().value }
    }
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
    yield { checkpoint: "settled", value: read().value }
  } finally {
    registry.dispose()
  }
}

const Counted = Schema.Struct({
  sections: Schema.Array(Schema.Struct({ count: Schema.Finite }))
})
const isCounted = Schema.is(Counted)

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
      for await (const { checkpoint, value } of observeView(
        normalized(history)
      ))
        observe(checkpoint, value)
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
          o.checkpoint === "step 1" && isCounted(o.value)
            ? {
                ...o,
                value: {
                  ...o.value,
                  sections: o.value.sections.map((section, i) =>
                    i === 0 ? { ...section, count: section.count + 1 } : section
                  )
                }
              }
            : o
        )
    }
  ]
})
