/*
This oracle owns two promises of moving tickets to another project: the
move plan keeps what the destination supports and reports the rest as
dropped, and every mention still points at the same ticket afterwards. It
checks `planTicketMove` and the three mention rewriters in
`packages/shared/src/tickets/move.ts`.

```ts
planTicketMove(ticket, destination) // → kept + dropped = the ticket's type, tags, assignees and estimate
planTicketMove(ticket, destination) // → status: requested, else current if the destination has it, else its first
rewriteMentionsInMovedTicket(body, move) // → every mention resolves to the same ticket, read from the new project
rewriteMentionsOfMovedTickets(text, move, "web") // → mentions of moved tickets follow them
```

Why does a mention that no move touched still change? A ticket body that
says `[T-3](mention:ticket/T-3)` meant T-3 of the project it was written
in. Once the ticket lives in another project, the same text would mean that
project's T-3, so the rewrite must spell out `web/T-3`.

Two parts decide every result. The resolution: a mention without a project
belongs to the project its text lives in, and a moved ticket's old id in
the old project now names its new id in the new project. The label: a
label that was the old ticket id becomes the new id; any other label stays.

C1, for every ticket and destination, kept and dropped split the tags and
the assignees in order, the type is kept exactly when it is none, an epic,
or one the destination has, and the estimate is kept exactly when its unit
is the destination's estimation mode (`MoveDrops` descriptions in
`move.ts`). An assignee is kept when its owner, the user behind an
`agent:<provider>:<user>` id, is a member. C2, the status is the requested
one, else the current status when the destination has it, else the
destination's first status (`MoveTicketInput.status`: "Omit to keep the
current status when the destination has it, or its first status
otherwise"). C3, for every text and move, every ticket and comment mention
in the moved ticket, in other tickets of the old project, and in tickets
elsewhere resolves to the same ticket and comment after the rewrite, its
label follows the id only when it was the old id, and the text around the
mentions is unchanged (decision by Luuk Munneke, GitHub Atchferox,
2026-12-04). A mention with an empty project, `mention:ticket//T-1`, names
the ticket in the project the text belongs to (same decision).
`movedTicketMentionTarget` gives the same target for an
import reference as the rewrite gives its mention.

How the oracle knows. The model computes each plan field from the ticket
and the destination, and resolves each mention by the two rules above. The
histories draw tickets, destinations, and texts from small sets so tags,
members, agent assignees, types and statuses collide. The driver records
the plan and, for each text, the mentions it contains with where they
resolve; the check compares both with the model.

Limits. Mentions inside inline code are not generated: whether a rewrite
should touch them is undecided. Labels never contain `]`, because ticket and
comment mentions are labelled with the ticket id.
*/
import {
  type ConstructedHistory,
  differs,
  oracleProperty,
  pass,
  violation
} from "@tanstack/oracles"
import fc from "fast-check"

// Production loads inside the driver, so a module that fails to load is a
// recorded failure rather than a file that never runs.
const move = () => import("../packages/shared/src/tickets/move")
const mentions = () => import("../packages/shared/src/comments/mentions")

const threw = (
  observations: ReadonlyArray<{ checkpoint: string; value: unknown }>,
  law: string
) => {
  const error = observations.find((o) => o.checkpoint === "error")
  return error === undefined
    ? undefined
    : violation("error", `production threw ${String(error.value)}`, law)
}

// C1 and C2: the plan.
const UNITS = ["points", "tshirt", "time"] as const
type Unit = (typeof UNITS)[number]

type PlanHistory = Readonly<{
  type: "bug" | "task" | "epic" | null
  status: "todo" | "doing" | "review"
  tags: ReadonlyArray<"x" | "y" | "z">
  assignees: ReadonlyArray<string>
  estimate: Unit | null | "absent"
  statuses: ReadonlyArray<"todo" | "doing" | "done">
  types: ReadonlyArray<"bug" | "feature">
  destinationTags: ReadonlyArray<"x" | "z" | "w">
  members: ReadonlyArray<"u1" | "u2">
  estimation: "off" | Unit
  requested: "done" | "todo" | null
}>

const planArbitrary = fc.record({
  type: fc.constantFrom("bug" as const, "task" as const, "epic" as const, null),
  status: fc.constantFrom("todo" as const, "doing" as const, "review" as const),
  tags: fc.shuffledSubarray(["x" as const, "y" as const, "z" as const]),
  assignees: fc.shuffledSubarray([
    "u1",
    "u2",
    "u3",
    "agent:t3code:u2",
    "agent:t3code:u3",
    "agent:other:u1"
  ]),
  estimate: fc.constantFrom(...UNITS, null, "absent" as const),
  statuses: fc.shuffledSubarray([
    "todo" as const,
    "doing" as const,
    "done" as const
  ]),
  types: fc.subarray(["bug" as const, "feature" as const]),
  destinationTags: fc.subarray(["x" as const, "z" as const, "w" as const]),
  members: fc.subarray(["u1" as const, "u2" as const]),
  estimation: fc.constantFrom("off" as const, ...UNITS),
  requested: fc.constantFrom("done" as const, "todo" as const, null)
})

const estimateOf = (unit: Unit | null) => {
  if (unit === null) return null
  if (unit === "points") return { unit, value: 3 }
  if (unit === "tshirt") return { unit, value: "M" as const }
  return { unit, minutes: 60 }
}

// An `agent:<provider>:<user>` id belongs to its user when the provider is
// one the app runs (`t3code`); any other id is its own owner.
const ownerOf = (assignee: string) => {
  const agent = /^agent:t3code:(.+)$/.exec(assignee)
  return agent === null ? assignee : agent[1]
}

const expectedPlan = (history: PlanHistory) => {
  const keepsType =
    history.type === null ||
    history.type === "epic" ||
    history.types.some((type) => type === history.type)
  const knownTag = (tag: string) =>
    history.destinationTags.some((known) => known === tag)
  const member = (assignee: string) =>
    history.members.some((user) => user === ownerOf(assignee))
  const hasEstimate = history.estimate !== null && history.estimate !== "absent"
  const keepsEstimate = hasEstimate && history.estimate === history.estimation
  return {
    type: keepsType ? history.type : null,
    status:
      history.requested ??
      (history.statuses.some((status) => status === history.status)
        ? history.status
        : (history.statuses[0] ?? null)),
    tags: history.tags.filter(knownTag),
    assignees: history.assignees.filter(member),
    keepsEstimate,
    dropped: {
      type: keepsType ? null : history.type,
      tags: history.tags.filter((tag) => !knownTag(tag)),
      assignees: history.assignees.filter((assignee) => !member(assignee)),
      estimate: hasEstimate && !keepsEstimate
    }
  }
}

const planStates = (history: PlanHistory) => {
  const plan = expectedPlan(history)
  return [
    ...(plan.dropped.type !== null ? ["type dropped"] : []),
    ...(history.type === "epic" ? ["epic kept"] : []),
    ...(history.assignees.some((a) => a.startsWith("agent:t3code:")) &&
    plan.assignees.some((a) => a.startsWith("agent:t3code:"))
      ? ["agent kept through its owner"]
      : []),
    ...(plan.dropped.estimate ? ["estimate dropped"] : []),
    ...(history.requested === null &&
    plan.status === history.statuses[0] &&
    plan.status !== history.status
      ? ["status falls back to the first"]
      : []),
    ...(plan.status === null ? ["no status"] : [])
  ]
}

const planConstructed: ReadonlyArray<ConstructedHistory<PlanHistory>> = [
  {
    name: "a bug moved to a project without bugs",
    enters: ["type dropped", "estimate dropped"],
    build: (base) => ({
      ...base,
      type: "bug",
      types: ["feature"],
      estimate: "points",
      estimation: "tshirt"
    })
  },
  {
    name: "an epic",
    enters: ["epic kept"],
    build: (base) => ({ ...base, type: "epic" })
  },
  {
    name: "an agent of a member",
    enters: ["agent kept through its owner"],
    build: (base) => ({
      ...base,
      assignees: ["agent:t3code:u2"],
      members: ["u2"]
    })
  },
  {
    name: "a status the destination lacks",
    enters: ["status falls back to the first"],
    build: (base) => ({
      ...base,
      status: "review",
      statuses: ["done", "todo"],
      requested: null
    })
  },
  {
    name: "a destination without statuses",
    enters: ["no status"],
    build: (base) => ({ ...base, statuses: [], requested: null })
  }
]

oracleProperty({
  id: "ticket-move-plan",
  law: {
    statement:
      "For every ticket and destination, planTicketMove splits tags and assignees into kept and dropped in order, keeps the type exactly when it is none, an epic, or one the destination has, keeps the estimate exactly when its unit is the destination's mode, and picks the requested status, else the current one if the destination has it, else the destination's first.",
    authority:
      "packages/shared/src/tickets/move.ts MoveDrops and MoveTicketInput.status descriptions. Adopted by Luuk Munneke (GitHub Atchferox), 2026-12-04.",
    limits: "Tickets carry no duplicate tags or assignees."
  },
  owns: ["packages/shared/src/tickets/move.ts#planTicketMove"],
  histories: {
    arbitrary: planArbitrary,
    states: [
      "type dropped",
      "epic kept",
      "agent kept through its owner",
      "estimate dropped",
      "status falls back to the first",
      "no status"
    ],
    runs: 200,
    fixedSeeds: [1],
    constructed: planConstructed
  },
  reached: (history) => planStates(history),
  model: (history) => expectedPlan(history),
  driver: async (history, observe) => {
    try {
      const { planTicketMove } = await move()
      const plan = planTicketMove(
        {
          type: history.type,
          status: history.status,
          tags: history.tags,
          assignees: history.assignees,
          ...(history.estimate === "absent"
            ? {}
            : { estimate: estimateOf(history.estimate) })
        },
        {
          statuses: history.statuses,
          types: new Set(history.types),
          tags: history.destinationTags,
          memberIds: new Set(history.members),
          estimation: history.estimation
        },
        history.requested ?? undefined
      )
      observe("plan", {
        type: plan.type,
        status: plan.status,
        tags: [...plan.tags],
        assignees: [...plan.assignees],
        keepsEstimate: plan.keepsEstimate,
        dropped: {
          type: plan.dropped.type,
          tags: [...plan.dropped.tags],
          assignees: [...plan.dropped.assignees],
          estimate: plan.dropped.estimate
        }
      })
    } catch (error) {
      observe("error", String(error))
    }
  },
  check: (_history, observations, expected) =>
    threw(observations, "C1-C2 plan") ??
    differs(
      "plan",
      "C1-C2 plan",
      observations.find((o) => o.checkpoint === "plan")?.value,
      expected
    ) ??
    pass,
  calibrations: [
    {
      name: "a plan that keeps an unknown tag",
      law: "C1-C2 plan",
      history: { constructed: "an epic" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "plan" && typeof o.value === "object"
            ? { ...o, value: { ...o.value, keepsEstimate: "wrong" } }
            : o
        )
    }
  ]
})

// C3: mentions. Tickets T-1 and T-2 move from web to app as T-7 and T-8.
const FROM = "web"
const TO = "app"
const MOVED = new Map([
  ["T-1", "T-7"],
  ["T-2", "T-8"]
])
const PLACES = ["moved", "web", "ops"] as const
type Place = (typeof PLACES)[number]

type MentionPiece = Readonly<{
  kind: "ticket" | "comment"
  project: "web" | "app" | "ops" | "" | null
  id: "T-1" | "T-2" | "T-3" | "T-7"
  labelIsId: boolean
}>
// Links that look like mentions but name no ticket or comment: a rewrite
// leaves them as written.
const OTHER_LINKS = [
  "[Ann](mention:user/u1)",
  "[T-1](mention:ticket/)",
  "[T-1](mention:nope/T-1)",
  "[T-1](mention:/T-1)",
  "[T-1](mention:comment/T-1)",
  "[T-1](mention:comment/web/T-1/)",
  "[T-1](mention:comment//c9)"
] as const
type Piece = MentionPiece | "text" | " and " | (typeof OTHER_LINKS)[number]

type MentionHistory = Readonly<{ place: Place; pieces: ReadonlyArray<Piece> }>

const mentionPiece = fc.record({
  kind: fc.constantFrom("ticket" as const, "comment" as const),
  project: fc.constantFrom(
    "web" as const,
    "app" as const,
    "ops" as const,
    "" as const,
    null
  ),
  id: fc.constantFrom(
    "T-1" as const,
    "T-2" as const,
    "T-3" as const,
    "T-7" as const
  ),
  labelIsId: fc.boolean()
})

const mentionArbitrary = fc.record({
  place: fc.constantFrom(...PLACES),
  pieces: fc.array(
    fc.oneof(
      mentionPiece,
      fc.constantFrom("text" as const, " and " as const, ...OTHER_LINKS)
    ),
    { maxLength: 5 }
  )
})

const target = (piece: MentionPiece) =>
  `${piece.project === null ? "" : `${piece.project}/`}${piece.id}${piece.kind === "comment" ? "/c9" : ""}`

const textOf = (history: MentionHistory) =>
  history.pieces
    .map((piece) =>
      typeof piece === "string"
        ? piece
        : `[${piece.labelIsId ? piece.id : "the bug"}](mention:${piece.kind}/${target(piece)})`
    )
    .join("")

// The project a text belongs to, before and after the move.
const writtenIn = (place: Place, moved: boolean) =>
  place === "moved" ? (moved ? TO : FROM) : place

// A mention without a project, or with an empty one, names a ticket in the
// project the text belongs to.
const isRelative = (piece: MentionPiece) =>
  piece.project === null || piece.project === ""

const mentionedProject = (piece: MentionPiece, place: Place) =>
  piece.project === null || piece.project === ""
    ? writtenIn(place, false)
    : piece.project

const resolvedAfterMove = (piece: MentionPiece, place: Place) => {
  const project = mentionedProject(piece, place)
  const next = project === FROM ? MOVED.get(piece.id) : undefined
  return {
    kind: piece.kind,
    project: next === undefined ? project : TO,
    id: next ?? piece.id,
    comment: piece.kind === "comment" ? "c9" : null,
    label: piece.labelIsId ? (next ?? piece.id) : "the bug"
  }
}

const expectedMentions = (history: MentionHistory) => ({
  mentions: history.pieces.flatMap((piece) =>
    typeof piece === "string" ? [] : [resolvedAfterMove(piece, history.place)]
  ),
  around: history.pieces
    .map((piece) => (typeof piece === "string" ? piece : "@"))
    .join("")
})

const WELL_FORMED =
  /^mention:(?:ticket\/(?:[^/)]*\/)?[^/)]+|comment\/(?:[^/)]*\/)?[^/)]+\/[^/)]+)$/
const TICKET_OR_COMMENT_LINK =
  /\[[^\]]*\]\(mention:(?:ticket\/(?:[^/)]*\/)?[^/)]+|comment\/(?:[^/)]*\/)?[^/)]+\/[^/)]+)\)/g

const parseTarget = (kind: string, id: string, place: Place) => {
  const parts = id.split("/")
  const [ticketPart, comment] =
    kind === "comment" ? [parts.slice(0, -1), parts.at(-1)] : [parts, undefined]
  const [project, ticket] =
    ticketPart.length === 1 || ticketPart[0] === ""
      ? [writtenIn(place, true), ticketPart.at(-1)]
      : ticketPart
  return { kind, project, id: ticket, comment: comment ?? null }
}

const rewrite = async (history: MentionHistory) => {
  const { rewriteMentionsInMovedTicket, rewriteMentionsOfMovedTickets } =
    await move()
  const text = textOf(history)
  const context = { fromProject: FROM, toProject: TO, moved: MOVED }
  return history.place === "moved"
    ? rewriteMentionsInMovedTicket(text, context)
    : rewriteMentionsOfMovedTickets(text, context, history.place)
}

const mentionStates = (history: MentionHistory) => {
  const mentions = history.pieces.filter((piece) => typeof piece !== "string")
  const movedMention = mentions.some(
    (piece) =>
      mentionedProject(piece, history.place) === FROM && MOVED.has(piece.id)
  )
  return [
    ...(movedMention ? ["a mention of a moved ticket"] : []),
    ...(history.place === "moved" &&
    mentions.some((piece) => isRelative(piece) && !MOVED.has(piece.id))
      ? ["a relative mention left behind"]
      : []),
    ...(mentions.some((piece) => piece.kind === "comment" && movedMention)
      ? ["a comment mention"]
      : [])
  ]
}

const mentionConstructed: ReadonlyArray<ConstructedHistory<MentionHistory>> = [
  {
    name: "a moved ticket mentions a ticket it left behind",
    enters: ["a relative mention left behind"],
    build: (base) => ({
      ...base,
      place: "moved",
      pieces: [{ kind: "ticket", project: null, id: "T-3", labelIsId: true }]
    })
  },
  {
    name: "a moved ticket mentions a ticket it left behind, with an empty project",
    enters: ["a relative mention left behind"],
    build: (base) => ({
      ...base,
      place: "moved",
      pieces: [{ kind: "comment", project: "", id: "T-3", labelIsId: true }]
    })
  },
  {
    name: "another ticket mentions a moved one",
    enters: ["a mention of a moved ticket"],
    build: (base) => ({
      ...base,
      place: "web",
      pieces: [
        "text",
        { kind: "ticket", project: null, id: "T-1", labelIsId: true }
      ]
    })
  },
  {
    name: "a comment on a moved ticket",
    enters: ["a mention of a moved ticket", "a comment mention"],
    build: (base) => ({
      ...base,
      place: "ops",
      pieces: [{ kind: "comment", project: "web", id: "T-2", labelIsId: false }]
    })
  }
]

oracleProperty({
  id: "ticket-move-mentions",
  law: {
    statement:
      "For every text and move, every ticket and comment mention in the moved ticket, in other tickets of the old project, and in tickets elsewhere resolves to the same ticket and comment after the rewrite; its label follows the id only when it was the old id; and the text around the mentions is unchanged.",
    authority:
      "Decision by Luuk Munneke (GitHub Atchferox), 2026-12-04: a move keeps every mention pointing at the same ticket, and a mention with an empty project (`mention:ticket//T-1`) names the ticket in the project the text belongs to.",
    limits:
      "Mentions inside inline code are not generated. Labels never contain `]`."
  },
  owns: [
    "packages/shared/src/tickets/move.ts#rewriteMentionsInMovedTicket",
    "packages/shared/src/tickets/move.ts#rewriteMentionsOfMovedTickets",
    "packages/shared/src/tickets/move.ts#movedTicketMentionTarget"
  ],
  histories: {
    arbitrary: mentionArbitrary,
    states: [
      "a mention of a moved ticket",
      "a relative mention left behind",
      "a comment mention"
    ],
    runs: 200,
    fixedSeeds: [1],
    constructed: mentionConstructed
  },
  reached: (history) => mentionStates(history),
  model: (history) => ({
    ...expectedMentions(history),
    targets: history.pieces.flatMap((piece) =>
      typeof piece === "string" || piece.kind !== "ticket"
        ? []
        : [resolvedAfterMove(piece, "moved")].map(
            ({ project, id }) => `${project === TO ? "" : `${project}/`}${id}`
          )
    )
  }),
  driver: async (history, observe) => {
    try {
      const { movedTicketMentionTarget } = await move()
      const { extractMentionLinks } = await mentions()
      const text = await rewrite(history)
      observe("mentions", {
        mentions: extractMentionLinks(text)
          .filter((link) => WELL_FORMED.test(link.href))
          .map((link) => {
            const [, kind, id] =
              /^mention:(ticket|comment)\/(.*)$/.exec(link.href) ?? []
            return {
              ...parseTarget(kind, id, history.place),
              label: link.label
            }
          }),
        around: text.replace(TICKET_OR_COMMENT_LINK, "@")
      })
      observe(
        "targets",
        history.pieces.flatMap((piece) =>
          typeof piece === "string" || piece.kind !== "ticket"
            ? []
            : [
                movedTicketMentionTarget(target(piece), {
                  fromProject: FROM,
                  toProject: TO,
                  moved: MOVED
                })
              ]
        )
      )
    } catch (error) {
      observe("error", String(error))
    }
  },
  check: (_history, observations, expected) =>
    threw(observations, "C3 mentions") ??
    differs(
      "mentions",
      "C3 mentions",
      observations.find((o) => o.checkpoint === "mentions")?.value,
      { mentions: expected.mentions, around: expected.around }
    ) ??
    differs(
      "targets",
      "C3 mentions",
      observations.find((o) => o.checkpoint === "targets")?.value,
      expected.targets
    ) ??
    pass,
  calibrations: [
    {
      name: "a rewrite that leaves a moved ticket's old id",
      law: "C3 mentions",
      history: { constructed: "another ticket mentions a moved one" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "targets" ? { ...o, value: ["web/T-1"] } : o
        )
    }
  ]
})
