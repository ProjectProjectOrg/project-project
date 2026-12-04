/*
This oracle owns the promise that a coalesced ticket edit stands in for the
edits it replaced. While one update is in flight, `coalescingMutation` folds
every later edit with `mergeTicketEdit` and sends one payload, so the ticket
the server stores and the ticket the UI shows must both equal the edits
applied one by one. It owns `mergeTicketEdit`, `composeListEdit`, the
frontend's `applyTicketDetailPatch` with `applyListEdit`, `toUpdateInput`, and
the server's `applyTicketPatch`.

```ts
applyTicketDetailPatch(t, mergeTicketEdit(a, b)) // → applyTicketDetailPatch(applyTicketDetailPatch(t, a), b)
applyServerPatch(doc, toUpdateInput(mergeTicketEdit(a, b))) // → the document after a, then b
mergeTicketEdit({ assignees: { remove: ["c"] } }, { assignees: { add: ["c"] } }) // → c moves to the end, as it does one by one
```

Why can a merge that keeps every value still be wrong? With assignees
`[a, c]`, removing `c` and then adding it back appends it: `[a, c]` becomes
`[a]` and then `[a, c]`, but `[a, c] + b` added in the same second edit
gives `[a, b, c]`. A merge that cancels the remove against the add keeps `c`
in its old slot and gives `[a, c, b]`. Same members, different order, and
the server's `listChanged` treats order as a change.

Three parts make the behaviour necessary. The queue: edits made while a
request is in flight are folded left into one pending edit. The list edit:
a list replaces the field, `{ add, remove }` removes against the current
list and appends what it adds, keeping order. The scalar fields: a later
edit's value wins, and a field the edit leaves out is kept.

Laws. A1, for every ticket and every sequence of one to five edits folded
with `mergeTicketEdit`, `applyTicketDetailPatch` of the merged edit equals
applying each edit in turn, on every field it shows, list order included
(`listEdit.test.ts` "ends with the same values as applying both edits in
order" and "keeping its order"; `ticketPatch.test.ts` "keeps every queued tag
change"; the list-edit descriptions on `UpdateTicketInput`). A2, for the same
histories, the server's `applyTicketPatch` of `toUpdateInput(merged)` equals
the server document after each edit in turn, on every field an edit can
set but the flag. On the server, `null` clears the estimate, parent and
flag (`UpdateTicketInput.flag`: "`null` removes the flag"). The flag is
decided once per batch: decision by Luuk Munneke (GitHub Atchferox),
2026-12-04: a batch's flag is its last flag edit applied to the stored
flag, so a batch that ends on the stored reason keeps the stored flag, its
author and its time. The server trims the reason, and the same reason keeps
the flag as it was.

How the oracle knows. The model applies each edit to a plain record in
turn, by the rules above, without production code. The histories draw tags
and assignees from four values so removals, re-adds and replacements
collide, and constructed histories force a remove followed by a re-add, a
field set only by an earlier edit, and a move without a predicted rank after
a move with one. The driver folds the edits with `mergeTicketEdit` exactly
as the queue does and records the merged ticket's fields; the check compares
them with the model.

Limits. Edits never carry a field as an explicit `undefined`; how the merge
should treat one is undecided. The actor and clock are fixed, so flag
stamps are compared for one editor and one instant. `sprint`, and where
`TicketCommands` places the ticket from the payload's move, are outside this
oracle; it checks only that the payload carries the last move.
*/
import {
  type Estimate,
  TagName,
  TicketId,
  TicketRank,
  TicketStatus,
  TypeKey
} from "@pp/shared"
import { makeTicketDetail } from "@pp/shared/tickets/testing"
import {
  type ConstructedHistory,
  differs,
  oracleProperty,
  pass,
  violation
} from "@tanstack/oracles"
import fc from "fast-check"

import {
  applyTicketDetailPatch,
  mergeTicketEdit,
  type TicketEdit,
  toUpdateInput
} from "../apps/frontend/src/features/tickets/lib/ticketPatch"
import type * as TicketDocs from "../packages/server-core/src/tickets/TicketDocs"
import { applyTicketPatch as applyServerPatch } from "../packages/server-core/src/tickets/ticketPatch"

const VALUES = ["a", "b", "c", "d"] as const
type Value = (typeof VALUES)[number]

const RELATED = ["T-4", "T-5"] as const
type Related = (typeof RELATED)[number]

type ListEditHistory =
  | { kind: "replace"; values: ReadonlyArray<Value> }
  | {
      kind: "change"
      add: ReadonlyArray<Value> | null
      remove: ReadonlyArray<Value> | null
    }

type EditHistory = Readonly<{
  title?: "One" | "Two"
  status?: "todo" | "doing" | "done"
  type?: "bug" | "task" | null
  priority?: "low" | "med" | "high"
  points?: 1 | 3 | null
  tags?: ListEditHistory
  assignees?: ListEditHistory
  body?: "A" | "B"
  parent?: "T-2" | "T-3" | null
  flag?: "" | "blocked" | " blocked " | "old" | null
  move?: Readonly<{ after: "T-8" | "T-9"; rank: "r1" | "r2" | null }>
  blockedBy?: ReadonlyArray<Related>
  relatedTo?: ReadonlyArray<Related>
}>

type History = Readonly<{
  tags: ReadonlyArray<Value>
  assignees: ReadonlyArray<Value>
  flagged: boolean
  edits: ReadonlyArray<EditHistory>
}>

const values = fc.subarray([...VALUES])
const listEdit = fc.oneof(
  fc.record({ kind: fc.constant("replace" as const), values }),
  fc.record({
    kind: fc.constant("change" as const),
    add: fc.option(fc.shuffledSubarray([...VALUES]), { nil: null }),
    remove: fc.option(fc.shuffledSubarray([...VALUES]), { nil: null })
  })
)
const edit = fc.record(
  {
    title: fc.constantFrom("One" as const, "Two" as const),
    status: fc.constantFrom("todo" as const, "doing" as const, "done" as const),
    type: fc.constantFrom("bug" as const, "task" as const, null),
    priority: fc.constantFrom("low" as const, "med" as const, "high" as const),
    points: fc.constantFrom(1 as const, 3 as const, null),
    tags: listEdit,
    assignees: listEdit,
    body: fc.constantFrom("A" as const, "B" as const),
    parent: fc.constantFrom("T-2" as const, "T-3" as const, null),
    flag: fc.constantFrom(
      "" as const,
      "blocked" as const,
      " blocked " as const,
      "old" as const,
      null
    ),
    move: fc.record({
      after: fc.constantFrom("T-8" as const, "T-9" as const),
      rank: fc.constantFrom("r1" as const, "r2" as const, null)
    }),
    blockedBy: fc.subarray([...RELATED]),
    relatedTo: fc.subarray([...RELATED])
  },
  { requiredKeys: [] }
)
const arbitrary = fc.record({
  tags: fc.shuffledSubarray([...VALUES]),
  assignees: fc.shuffledSubarray([...VALUES]),
  flagged: fc.boolean(),
  edits: fc.array(edit, { minLength: 1, maxLength: 5 })
})

// The plan: the history's edits as the queue receives them.
const AT = new Date("2026-04-02T00:00:00.000Z")
const ACTOR = "user-1"
const FLAGGED_AT = new Date("2026-04-01T00:00:00.000Z")

const toListEdit = (list: ListEditHistory) =>
  list.kind === "replace"
    ? list.values.map((value) => TagName.make(value))
    : {
        ...(list.add === null
          ? {}
          : { add: list.add.map((value) => TagName.make(value)) }),
        ...(list.remove === null
          ? {}
          : { remove: list.remove.map((value) => TagName.make(value)) })
      }

const toEstimate = (points: 1 | 3 | null) =>
  points === null
    ? null
    : ({ unit: "points", value: points } satisfies Estimate)

const toTicketEdit = (history: EditHistory) => {
  const edit: TicketEdit = {
    ...(history.title === undefined ? {} : { title: history.title }),
    ...(history.status === undefined
      ? {}
      : { status: TicketStatus.make(history.status) }),
    ...(history.type === undefined
      ? {}
      : { type: history.type === null ? null : TypeKey.make(history.type) }),
    ...(history.priority === undefined ? {} : { priority: history.priority }),
    ...(history.points === undefined
      ? {}
      : { estimate: toEstimate(history.points) }),
    ...(history.tags === undefined ? {} : { tags: toListEdit(history.tags) }),
    ...(history.assignees === undefined
      ? {}
      : { assignees: toListEdit(history.assignees) }),
    ...(history.body === undefined ? {} : { body: history.body }),
    ...(history.parent === undefined
      ? {}
      : {
          parent:
            history.parent === null
              ? null
              : {
                  id: TicketId.make(history.parent),
                  title: `Parent ${history.parent}`,
                  type: null
                }
        }),
    ...(history.flag === undefined
      ? {}
      : {
          flag:
            history.flag === null
              ? null
              : history.flag === ""
                ? { by: ACTOR, at: AT }
                : { reason: history.flag, by: ACTOR, at: AT }
        }),
    ...(history.move === undefined
      ? {}
      : {
          position: {
            to: { after: TicketId.make(history.move.after) },
            rank:
              history.move.rank === null
                ? null
                : TicketRank.make(history.move.rank)
          }
        }),
    ...(history.blockedBy === undefined
      ? {}
      : { blockedBy: history.blockedBy.map((id) => TicketId.make(id)) }),
    ...(history.relatedTo === undefined
      ? {}
      : { relatedTo: history.relatedTo.map((id) => TicketId.make(id)) })
  }
  return edit
}

// The queue folds every pending edit into one, left to right.
const merged = (history: History) =>
  history.edits.map(toTicketEdit).reduce(mergeTicketEdit)

// The model: a plain record, and each edit applied to it in turn.
type ModelTicket = Readonly<{
  title: string
  status: string
  type: string | null
  priority: string
  rank: string
  points: number | null
  tags: ReadonlyArray<string>
  assignees: ReadonlyArray<string>
  body: string
  parent: string | null
  flag: Readonly<{ reason: string | null; by: string; at: number }> | null
}>

const unique = (list: ReadonlyArray<string>) => [...new Set(list)]

// UpdateTicketInput: "A list replaces the field; `{ add, remove }` changes
// the current one." listEdit.test.ts: removes against the current list and
// keeps its order, so additions go to the end.
const listAfter = (
  current: ReadonlyArray<string>,
  list: ListEditHistory | undefined
) => {
  if (list === undefined) return current
  if (list.kind === "replace") return unique(list.values)
  const removed = new Set<string>(list.remove ?? [])
  return unique([
    ...current.filter((value) => !removed.has(value)),
    ...(list.add ?? [])
  ])
}

const initialModel = (history: History) =>
  ({
    title: "T0",
    status: "todo",
    type: "task",
    priority: "med",
    rank: "a0",
    points: null,
    tags: history.tags,
    assignees: history.assignees,
    body: "",
    parent: null,
    flag: history.flagged
      ? { reason: "old", by: "user-0", at: FLAGGED_AT.getTime() }
      : null
  }) satisfies ModelTicket

// ticketPatch.ts: "Fields absent from the patch are kept"; `null` clears a
// nullable field. A move with no predicted rank predicts none, so the rank
// is kept.
const clientStep = (ticket: ModelTicket, edit: EditHistory) =>
  ({
    title: edit.title ?? ticket.title,
    status: edit.status ?? ticket.status,
    type: edit.type === undefined ? ticket.type : edit.type,
    priority: edit.priority ?? ticket.priority,
    rank: edit.move?.rank ?? ticket.rank,
    points: edit.points === undefined ? ticket.points : edit.points,
    tags: listAfter(ticket.tags, edit.tags),
    assignees: listAfter(ticket.assignees, edit.assignees),
    body: edit.body ?? ticket.body,
    parent: edit.parent === undefined ? ticket.parent : edit.parent,
    flag:
      edit.flag === undefined
        ? ticket.flag
        : edit.flag === null
          ? null
          : {
              reason: edit.flag === "" ? null : edit.flag,
              by: ACTOR,
              at: AT.getTime()
            }
  }) satisfies ModelTicket

// UpdateTicketInput.flag: `null` removes the flag. The server trims the
// reason, and the same reason again keeps the flag as it was.
const serverFlag = (
  current: ModelTicket["flag"],
  flag: EditHistory["flag"]
) => {
  if (flag === undefined) return current
  if (flag === null) return null
  const reason = flag.trim() === "" ? null : flag.trim()
  if (current !== null && current.reason === reason) return current
  return { reason, by: ACTOR, at: AT.getTime() }
}

const serverStep = (ticket: ModelTicket, edit: EditHistory) => ({
  ...clientStep(ticket, edit),
  rank: ticket.rank,
  flag: ticket.flag
})

// UpdateTicketInput.blockedBy and relatedTo: "Replaces the list; pass an
// empty list to clear." The last edit that sets one decides it.
const lastList = (history: History, field: "blockedBy" | "relatedTo") => {
  const last = history.edits.findLast((edit) => edit[field] !== undefined)?.[
    field
  ]
  return last === undefined || last.length === 0 ? null : unique(last)
}

// The server applies one payload: the flag is the batch's last flag edit,
// the payload's move is the last move, and the editor is stamped.
const expectedOnServer = (history: History) => ({
  ...expectedAfter(history, serverStep),
  flag: serverFlag(
    initialModel(history).flag,
    history.edits.findLast((edit) => edit.flag !== undefined)?.flag
  ),
  moveTo:
    history.edits.findLast((edit) => edit.move !== undefined)?.move?.after ??
    null,
  blockedBy: lastList(history, "blockedBy"),
  relatedTo: lastList(history, "relatedTo"),
  updatedBy: ACTOR,
  updatedAt: AT.getTime()
})

function expectedAfter(
  history: History,
  step: (ticket: ModelTicket, edit: EditHistory) => ModelTicket
) {
  return history.edits.reduce(step, initialModel(history))
}

// The states the laws need, read off the plan.
const removesThenReadds = (history: History, field: "tags" | "assignees") =>
  history.edits.some((first, index) =>
    history.edits.slice(index + 1).some((later) => {
      const removed = first[field]
      const added = later[field]
      return (
        removed?.kind === "change" &&
        added?.kind === "change" &&
        (removed.remove ?? []).some((value) =>
          (added.add ?? []).includes(value)
        )
      )
    })
  )

const keepsEarlierField = (history: History) =>
  history.edits.length > 1 &&
  history.edits[0].title !== undefined &&
  history.edits.slice(1).every((later) => later.title === undefined)

const rankLessMoveAfterRanked = (history: History) =>
  history.edits.some(
    (first, index) =>
      first.move !== undefined &&
      first.move.rank !== null &&
      history.edits
        .slice(index + 1)
        .some((later) => later.move !== undefined && later.move.rank === null)
  )

const reached = (history: History) => [
  ...(removesThenReadds(history, "assignees") ||
  removesThenReadds(history, "tags")
    ? ["removed then re-added"]
    : []),
  ...(keepsEarlierField(history) ? ["set only by an earlier edit"] : []),
  ...(rankLessMoveAfterRanked(history)
    ? ["move without a rank after a ranked move"]
    : [])
]

const states = [
  "removed then re-added",
  "set only by an earlier edit",
  "move without a rank after a ranked move"
]

const constructed: ReadonlyArray<ConstructedHistory<History>> = [
  {
    name: "remove then re-add an assignee",
    enters: ["removed then re-added"],
    build: (base: History) => ({
      ...base,
      assignees: ["a", "c"],
      edits: [
        { assignees: { kind: "change", add: ["a"], remove: ["c"] } },
        { assignees: { kind: "change", add: ["b", "c"], remove: null } }
      ]
    })
  },
  {
    name: "title set only by the first edit",
    enters: ["set only by an earlier edit"],
    build: (base: History) => ({
      ...base,
      edits: [{ title: "One" }, { priority: "high" }]
    })
  },
  {
    name: "a move without a rank after a ranked one",
    enters: ["move without a rank after a ranked move"],
    build: (base: History) => ({
      ...base,
      edits: [
        { move: { after: "T-9", rank: "r1" } },
        { move: { after: "T-8", rank: null } }
      ]
    })
  }
]

const histories = {
  arbitrary,
  states,
  runs: 100,
  fixedSeeds: [1],
  constructed
}

const fromFlag = (
  flag: Readonly<{ reason?: string; by: string; at: Date }> | null | undefined
) =>
  flag === null || flag === undefined
    ? null
    : { reason: flag.reason ?? null, by: flag.by, at: flag.at.getTime() }

const initialTicket = (history: History) =>
  makeTicketDetail({
    title: "T0",
    type: TypeKey.make("task"),
    tags: history.tags.map((value) => TagName.make(value)),
    assignees: [...history.assignees],
    flag: history.flagged
      ? { reason: "old", by: "user-0", at: FLAGGED_AT }
      : null
  })

type Observe = (checkpoint: string, value: unknown) => void

// A production error is an observation: no valid edit may throw.
const threw = (
  observations: ReadonlyArray<{ checkpoint: string; value: unknown }>,
  law: string
) => {
  const error = observations.find((o) => o.checkpoint === "error")
  return error === undefined
    ? undefined
    : violation("error", `production threw ${String(error.value)}`, law)
}

const observeTicket = (history: History, observe: Observe) => {
  const ticket = applyTicketDetailPatch(initialTicket(history), merged(history))
  observe("merged", {
    title: ticket.title,
    status: ticket.status,
    type: ticket.type,
    priority: ticket.priority,
    rank: ticket.rank,
    points: ticket.estimate?.unit === "points" ? ticket.estimate.value : null,
    tags: [...ticket.tags],
    assignees: [...ticket.assignees],
    body: ticket.body,
    parent: ticket.parent?.id ?? null,
    flag: fromFlag(ticket.flag)
  })
}

oracleProperty({
  id: "ticket-edit-merge-client",
  law: {
    statement:
      "For every ticket and every sequence of one to five edits folded with mergeTicketEdit, applyTicketDetailPatch of the merged edit equals applying each edit in turn, on every field, list order included.",
    authority:
      "packages/shared/src/tickets/listEdit.test.ts ('ends with the same values as applying both edits in order', 'keeping its order'); apps/frontend/src/features/tickets/lib/ticketPatch.test.ts ('keeps every queued tag change'); UpdateTicketInput list-edit descriptions. Adopted by Luuk Munneke (GitHub Atchferox), 2026-12-04.",
    limits:
      "No edit carries a field as an explicit undefined. Flag stamps use one actor and one instant."
  },
  owns: [
    "apps/frontend/src/features/tickets/lib/ticketPatch.ts#mergeTicketEdit",
    "apps/frontend/src/features/tickets/lib/ticketPatch.ts#applyTicketDetailPatch",
    "packages/shared/src/tickets/listEdit.ts#composeListEdit",
    "packages/shared/src/tickets/listEdit.ts#applyListEdit"
  ],
  histories,
  reached: (history) => reached(history),
  model: (history) => expectedAfter(history, clientStep),
  driver: (history, observe) => {
    try {
      observeTicket(history, observe)
    } catch (error) {
      observe("error", String(error))
    }
  },
  check: (_history, observations, expected) =>
    threw(observations, "A1 merged equals in turn") ??
    differs(
      "merged",
      "A1 merged equals in turn",
      observations.find((o) => o.checkpoint === "merged")?.value,
      expected
    ) ??
    pass,
  calibrations: [
    {
      name: "a merge that keeps the first title",
      law: "A1 merged equals in turn",
      history: { constructed: "title set only by the first edit" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "merged" && typeof o.value === "object"
            ? { ...o, value: { ...o.value, title: "T0" } }
            : o
        )
    }
  ]
})

const initialDocument = (history: History) =>
  ({
    id: TicketId.make("T-1"),
    title: "T0",
    status: TicketStatus.make("todo"),
    type: TypeKey.make("task"),
    priority: "med",
    rank: TicketRank.make("a0"),
    tags: history.tags.map((value) => TagName.make(value)),
    branch: null,
    pr: null,
    prState: null,
    lastTransitionedPr: null,
    assignees: [...history.assignees],
    archivedAt: null,
    createdBy: "user-0",
    createdAt: FLAGGED_AT,
    updatedBy: "user-0",
    updatedAt: FLAGGED_AT,
    body: "",
    commentsRegion: "",
    ...(history.flagged
      ? { flag: { reason: "old", by: "user-0", at: FLAGGED_AT } }
      : {})
  }) satisfies TicketDocs.TicketDocument

const observeDocument = (history: History, observe: Observe) => {
  const payload = toUpdateInput(merged(history))
  const document = applyServerPatch(
    initialDocument(history),
    payload,
    ACTOR,
    AT
  )
  observe("merged", {
    title: document.title,
    status: document.status,
    type: document.type,
    priority: document.priority,
    rank: document.rank,
    points:
      document.estimate?.unit === "points" ? document.estimate.value : null,
    tags: [...document.tags],
    assignees: [...document.assignees],
    body: document.body,
    parent: document.parent ?? null,
    flag: fromFlag(document.flag),
    moveTo:
      payload.position === undefined
        ? null
        : "after" in payload.position
          ? payload.position.after
          : payload.position.before,
    blockedBy:
      document.blockedBy === undefined ? null : [...document.blockedBy],
    relatedTo:
      document.relatedTo === undefined ? null : [...document.relatedTo],
    updatedBy: document.updatedBy,
    updatedAt: document.updatedAt.getTime()
  })
}

oracleProperty({
  id: "ticket-edit-merge-server",
  law: {
    statement:
      "For every ticket and every sequence of one to five edits folded with mergeTicketEdit, the server's applyTicketPatch of toUpdateInput(merged) equals the server document after each edit in turn, on every field an edit can set, except that the flag is the batch's last flag edit applied to the stored flag.",
    authority:
      "The coalescing queue sends the merged edit in place of the edits (apps/frontend/src/api/viewMutation.ts); UpdateTicketInput descriptions ('`null` removes the flag', list edits). Adopted by Luuk Munneke (GitHub Atchferox), 2026-12-04. Flag: decision by Luuk Munneke (GitHub Atchferox), 2026-12-04: a batch that ends on the stored reason keeps the stored flag.",
    limits:
      "The server places the ticket by the payload's move in TicketCommands, outside this oracle; it checks the payload carries the last move. No edit carries a field as an explicit undefined. One actor and one instant."
  },
  owns: [
    "apps/frontend/src/features/tickets/lib/ticketPatch.ts#mergeTicketEdit",
    "apps/frontend/src/features/tickets/lib/ticketPatch.ts#toUpdateInput",
    "packages/shared/src/tickets/listEdit.ts#composeListEdit",
    "packages/server-core/src/tickets/ticketPatch.ts#applyTicketPatch"
  ],
  histories: {
    ...histories,
    states: states.slice(0, 2),
    constructed: constructed.slice(0, 2)
  },
  reached: (history) =>
    reached(history).filter(
      (state) => state !== "move without a rank after a ranked move"
    ),
  model: (history) => expectedOnServer(history),
  driver: (history, observe) => {
    try {
      observeDocument(history, observe)
    } catch (error) {
      observe("error", String(error))
    }
  },
  check: (_history, observations, expected) =>
    threw(observations, "A2 server merged equals in turn") ??
    differs(
      "merged",
      "A2 server merged equals in turn",
      observations.find((o) => o.checkpoint === "merged")?.value,
      expected
    ) ??
    pass,
  calibrations: [
    {
      name: "a server that loses the body",
      law: "A2 server merged equals in turn",
      history: { constructed: "title set only by the first edit" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "merged" && typeof o.value === "object"
            ? { ...o, value: { ...o.value, body: "WRONG" } }
            : o
        )
    }
  ]
})
