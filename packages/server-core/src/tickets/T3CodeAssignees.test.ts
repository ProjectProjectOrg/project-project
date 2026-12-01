import { it } from "@effect/vitest"
import type { ActivityActor, ProjectScope } from "@pp/shared"
import * as Effect from "effect/Effect"
import { expect } from "vitest"

import { T3CodeAssignees } from "./T3CodeAssignees"
import {
  makeFakeTicketDocs,
  makeFakeTicketIndex,
  makeTicketDocument,
  makeTicketsLayer,
  ticketId
} from "./testing"
import * as TicketCommands from "./TicketCommands"

const mine = "t3code:user-1"
const theirs = "t3code:user-2"

const fixture = (
  documents: ReadonlyArray<ReturnType<typeof makeTicketDocument>>,
  connected = true
) => {
  const docs = makeFakeTicketDocs([])
  for (const document of documents) docs.documents.set(document.id, document)
  const started: Array<string> = []
  const layer = makeTicketsLayer("T", docs.layer, {
    ticketIndex: makeFakeTicketIndex(docs.documents)
  })
  const run = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      TicketCommands.TicketCommands | ProjectScope | ActivityActor
    >
  ) =>
    effect.pipe(
      Effect.provide(layer),
      Effect.provideService(T3CodeAssignees, {
        connected: () => Effect.succeed(connected),
        assigned: (id) => Effect.sync(() => started.push(id))
      })
    )
  return { docs, started, run }
}

it.effect("assigning your T3 Code starts the ticket once", () => {
  const { started, run } = fixture([makeTicketDocument("T-1")])
  return run(
    Effect.gen(function* () {
      const tickets = yield* TicketCommands.TicketCommands
      yield* tickets.update("T-1", { assignees: [mine] })
      yield* tickets.update("T-1", { title: "Renamed" })
      yield* tickets.update("T-1", { assignees: [mine, "user-2"] })
      expect(started).toEqual(["T-1"])
    })
  )
})

it.effect("creating a ticket assigned to your T3 Code starts it", () => {
  const { started, run } = fixture([])
  return run(
    Effect.gen(function* () {
      const tickets = yield* TicketCommands.TicketCommands
      const created = yield* tickets.create({ title: "New", assignees: [mine] })
      expect(started).toEqual([created.id])
    })
  )
})

it.effect("assigning it again after unassigning starts it again", () => {
  const { started, run } = fixture([
    makeTicketDocument("T-1", { assignees: [mine] })
  ])
  return run(
    Effect.gen(function* () {
      const tickets = yield* TicketCommands.TicketCommands
      yield* tickets.update("T-1", { assignees: [] })
      yield* tickets.update("T-1", { assignees: [mine] })
      expect(started).toEqual(["T-1"])
    })
  )
})

it.effect(
  "another member's T3 Code can't be assigned or unassigned by you",
  () => {
    const { docs, started, run } = fixture([
      makeTicketDocument("T-1"),
      makeTicketDocument("T-2", { assignees: [theirs] })
    ])
    return run(
      Effect.gen(function* () {
        const tickets = yield* TicketCommands.TicketCommands
        const added = yield* tickets
          .update("T-1", { assignees: [theirs] })
          .pipe(Effect.flip)
        const removed = yield* tickets
          .update("T-2", { assignees: [] })
          .pipe(Effect.flip)
        expect([added, removed]).toMatchObject([
          { _tag: "T3CodeAssigneeRefused", reason: "not_yours" },
          { _tag: "T3CodeAssigneeRefused", reason: "not_yours" }
        ])
        expect(docs.documents.get("T-2")?.assignees).toEqual([theirs])
        expect(started).toEqual([])
      })
    )
  }
)

it.effect("your T3 Code can't be assigned before you connect it", () => {
  const { started, run } = fixture([makeTicketDocument("T-1")], false)
  return run(
    Effect.gen(function* () {
      const tickets = yield* TicketCommands.TicketCommands
      const error = yield* tickets
        .update("T-1", { assignees: [mine] })
        .pipe(Effect.flip)
      expect(error).toMatchObject({
        _tag: "T3CodeAssigneeRefused",
        reason: "not_connected"
      })
      expect(started).toEqual([])
    })
  )
})

it.effect(
  "bulk assigning starts only tickets that weren't assigned yet",
  () => {
    const { started, run } = fixture([
      makeTicketDocument("T-1", { assignees: [mine] }),
      makeTicketDocument("T-2")
    ])
    return run(
      Effect.gen(function* () {
        const tickets = yield* TicketCommands.TicketCommands
        yield* tickets.bulkUpdate({
          tickets: [ticketId("T-1"), ticketId("T-2")],
          patch: { assignees: [mine] }
        })
        expect(started).toEqual(["T-2"])
      })
    )
  }
)
