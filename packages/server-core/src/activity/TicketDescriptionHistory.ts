import {
  ContentHash,
  NotFound,
  ProjectScope,
  type TicketDescriptionHistory as DescriptionHistory,
  type TicketDescriptionRevisionContent,
  type UserSummary
} from "@pp/shared"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"

import * as Markdown from "../markdown/Markdown"
import * as TicketDocs from "../tickets/TicketDocs"
import * as Users from "../users/Users"
import { presentActor, storedActorUserId, type StoredActor } from "./actorRow"
import { DESCRIPTION_EDIT_WINDOW_MS } from "./coalesce"
import * as TicketActivity from "./TicketActivity"

type HistoryError =
  | NotFound
  | Markdown.MarkdownError
  | TicketDocs.MalformedTicketDocument

export class TicketDescriptionHistory extends Context.Service<
  TicketDescriptionHistory,
  Readonly<{
    list: (
      ticketId: string
    ) => Effect.Effect<DescriptionHistory, HistoryError, ProjectScope>
    getRevision: (
      ticketId: string,
      revisionId: string
    ) => Effect.Effect<
      TicketDescriptionRevisionContent,
      HistoryError,
      ProjectScope
    >
  }>
>()("@pp/server-core/activity/TicketDescriptionHistory") {}

const isContentHash = Schema.is(ContentHash)

const hashOf = (hash: string | undefined) =>
  hash !== undefined && isContentHash(hash) ? hash : null

const actorKey = (actor: StoredActor) => {
  if (actor.kind === "system") return `system:${actor.source}`
  if (actor.kind === "imported")
    return `imported:${actor.source}:${actor.sourceId}`
  if (actor.kind === "agent") return `agent:${actor.userId}:${actor.clientId}`
  return `user:${actor.userId}`
}

type StoredRevision = Readonly<{
  id: string
  occurredAt: Date
  actor: StoredActor
  cause: TicketActivity.StoredTicketActivity["cause"]
  fromHash: ContentHash | null
  toHash: ContentHash | null
}>

export const coalesceDescriptionRevisions = (
  newestFirst: ReadonlyArray<TicketActivity.StoredTicketActivity>,
  stored?: ReadonlySet<string>
) => {
  const runs: Array<StoredRevision & Readonly<{ newestAt: number }>> = []
  const isAvailable = (
    fromHash: ContentHash | null,
    toHash: ContentHash | null
  ) =>
    stored !== undefined &&
    fromHash !== null &&
    toHash !== null &&
    stored.has(fromHash) &&
    stored.has(toHash)
  for (let i = newestFirst.length - 1; i >= 0; i -= 1) {
    const entry = newestFirst[i]
    if (entry === undefined || entry.change.kind !== "description_edited")
      continue
    const fromHash = hashOf(entry.change.fromHash)
    const toHash = hashOf(entry.change.toHash)
    if (fromHash !== null && fromHash === toHash) continue
    const at = entry.occurredAt.getTime()
    const last = runs.at(-1)
    const sameSession =
      last !== undefined &&
      actorKey(last.actor) === actorKey(entry.actor) &&
      last.cause === entry.cause &&
      at - last.newestAt <= DESCRIPTION_EDIT_WINDOW_MS
    const revertsSession =
      last !== undefined &&
      last.fromHash !== null &&
      toHash !== null &&
      last.fromHash === toHash
    const hidesStoredEdit =
      last !== undefined &&
      isAvailable(fromHash, toHash) &&
      !isAvailable(last.fromHash, last.toHash)
    if (sameSession && !revertsSession && !hidesStoredEdit) {
      runs[runs.length - 1] = {
        ...last,
        occurredAt: entry.occurredAt,
        toHash,
        newestAt: at
      }
      continue
    }
    runs.push({
      id: entry.id,
      occurredAt: entry.occurredAt,
      actor: entry.actor,
      cause: entry.cause,
      fromHash,
      toHash,
      newestAt: at
    })
  }
  return runs
    .toReversed()
    .map(
      ({ cause: _cause, newestAt: _newestAt, ...revision }) => revision
    ) satisfies ReadonlyArray<Omit<StoredRevision, "cause">>
}

const make = Effect.gen(function* () {
  const activity = yield* TicketActivity.TicketActivity
  const markdown = yield* Markdown.Markdown
  const ticketDocs = yield* TicketDocs.TicketDocs
  const users = yield* Users.Users

  const revisionsOf = Effect.fnUntraced(function* (ticketId: string) {
    const scope = yield* ProjectScope
    yield* ticketDocs.read(scope.orgSlug, scope.slug, ticketId)
    const rows = yield* activity.descriptionEdits(scope.projectId, [ticketId])
    const hashes = rows.flatMap(({ change }) =>
      change.kind === "description_edited"
        ? [hashOf(change.fromHash), hashOf(change.toHash)].filter(
            (hash) => hash !== null
          )
        : []
    )
    const stored = yield* markdown.existingDescriptionSnapshots(
      scope.orgSlug,
      scope.slug,
      hashes
    )
    return {
      scope,
      stored,
      revisions: coalesceDescriptionRevisions(rows, stored)
    }
  })

  const usersOf = (actors: ReadonlyArray<StoredActor>) =>
    Effect.map(
      users.findManyByIds([
        ...new Set(
          actors.flatMap((actor) => {
            const id = storedActorUserId(actor)
            return id === null ? [] : [id]
          })
        )
      ]),
      (found) => new Map<string, UserSummary>(found.map((u) => [u.id, u]))
    )

  const list = Effect.fn("TicketDescriptionHistory.list")(function* (
    ticketId: string
  ) {
    const { stored, revisions } = yield* revisionsOf(ticketId)
    const byId = yield* usersOf(revisions.map((revision) => revision.actor))
    const items = revisions.flatMap((revision) => {
      const actor = presentActor(revision.actor, byId)
      return actor === null
        ? []
        : [
            {
              ...revision,
              actor,
              available:
                revision.fromHash !== null &&
                revision.toHash !== null &&
                stored.has(revision.fromHash) &&
                stored.has(revision.toHash)
            }
          ]
    })
    return { items } satisfies DescriptionHistory
  })

  const getRevision = Effect.fn("TicketDescriptionHistory.getRevision")(
    function* (ticketId: string, revisionId: string) {
      const { scope, revisions } = yield* revisionsOf(ticketId)
      const revision = revisions.find(({ id }) => id === revisionId)
      if (
        revision === undefined ||
        revision.fromHash === null ||
        revision.toHash === null
      )
        return yield* new NotFound()
      const [byId, fromBody, toBody] = yield* Effect.all(
        [
          usersOf([revision.actor]),
          markdown.readDescriptionSnapshot(
            scope.orgSlug,
            scope.slug,
            revision.fromHash
          ),
          markdown.readDescriptionSnapshot(
            scope.orgSlug,
            scope.slug,
            revision.toHash
          )
        ],
        { concurrency: "unbounded" }
      )
      const actor = presentActor(revision.actor, byId)
      if (actor === null) return yield* new NotFound()
      return {
        id: revision.id,
        occurredAt: revision.occurredAt,
        actor,
        fromHash: revision.fromHash,
        toHash: revision.toHash,
        fromBody,
        toBody
      } satisfies TicketDescriptionRevisionContent
    }
  )

  return TicketDescriptionHistory.of({ list, getRevision })
})

export const layer = Layer.effect(TicketDescriptionHistory, make)
