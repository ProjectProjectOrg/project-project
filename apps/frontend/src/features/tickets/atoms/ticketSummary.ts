import {
  TICKET_CONTENT_BATCH_LIMIT,
  TicketContent,
  TicketContentLine,
  type Ticket,
  type TicketId
} from "@pp/shared"
import * as Arr from "effect/Array"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Atom from "effect/reactivity/Atom"

import { Api } from "@/api/Api"
import { Keys, projectScope } from "@/api/keys"

type ProjectParams = Readonly<{ orgSlug: string; slug: string }>

export type TicketSummaryRequest = ReturnType<typeof ticketSummaryRequest>

export const ticketSummaryRequest = (
  orgSlug: string,
  slug: string,
  id: TicketId
) =>
  ({
    _view: "ticketSummary",
    params: { orgSlug, slug, id }
  }) as const

type Batch = Readonly<{
  ids: Set<TicketId>
  found: Deferred.Deferred<ReadonlyMap<TicketId, Ticket>>
}>

// A doc can hold dozens of ticket chips. Every chip that asks in the same
// tick joins one request per project, read from the ticket index alone.
const batches = new Map<string, Batch>()

const fetchSummaries = (params: ProjectParams, ids: ReadonlyArray<TicketId>) =>
  Effect.forEach(
    Arr.chunksOf(ids, TICKET_CONTENT_BATCH_LIMIT),
    (chunk) =>
      Api.use((client) =>
        client.tickets.content({
          params,
          payload: { ids: chunk, kinds: ["Summary"] }
        })
      ),
    { concurrency: "unbounded" }
  ).pipe(
    Effect.map(
      (pages) =>
        new Map(
          pages
            .flat()
            .flatMap((line) =>
              TicketContentLine.guards.Found(line) &&
              TicketContent.guards.Summary(line.content)
                ? [[line.id, line.content.value] as const]
                : []
            )
        )
    )
  )

const summaryOf = Effect.fnUntraced(function* (
  params: ProjectParams,
  id: TicketId
) {
  const key = projectScope(params.orgSlug, params.slug)
  const open = batches.get(key)
  const batch = open ?? {
    ids: new Set<TicketId>(),
    found: yield* Deferred.make<ReadonlyMap<TicketId, Ticket>>()
  }
  batch.ids.add(id)
  if (open === undefined) {
    batches.set(key, batch)
    yield* Effect.yieldNow.pipe(
      Effect.andThen(
        Effect.suspend(() => {
          batches.delete(key)
          return fetchSummaries(params, [...batch.ids])
        })
      ),
      Effect.orDie,
      Effect.exit,
      Effect.flatMap((exit) => Deferred.done(batch.found, exit)),
      Effect.forkDetach
    )
  }
  return (yield* Deferred.await(batch.found)).get(id) ?? null
})

// A ticket's status, assignees and title for a chip, or null when it's gone
// or out of reach. It follows the ticket's own updates (the project's event
// stream invalidates its key), so a chip stays live.
export const ticketSummary = Atom.family((req: TicketSummaryRequest) => {
  const scope = projectScope(req.params.orgSlug, req.params.slug)
  return Api.runtime
    .atom(summaryOf(req.params, req.params.id))
    .pipe(
      Atom.withReactivity([
        Keys.ticket(scope, req.params.id),
        Keys.projectResync(scope)
      ]),
      Atom.setIdleTTL("2 minutes")
    )
})
