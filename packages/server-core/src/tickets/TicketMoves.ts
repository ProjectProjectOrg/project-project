import { Db } from "@pp/db"
import * as schema from "@pp/db/schema"
import {
  UnknownStatus,
  formatMentionHref,
  TicketId,
  type ProjectKey,
  TicketStatus,
  ProjectScope,
  ActivityActor,
  Forbidden,
  formatMovedFrom,
  planTicketMove,
  rewriteMentionsInMovedTicket,
  rewriteMentionsOfMovedTickets,
  Slug,
  type CurrentUser,
  type MovedTicket,
  type MoveDestination,
  type MoveMentionContext,
  type MoveTicketInput,
  type MoveTicketResult,
  isEpic,
  TicketChanged,
  TicketMoveRejected
} from "@pp/shared"
import { eq } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"

import * as Access from "../access/Access"
import { moveTicketActivity } from "../activity/activityRows"
import * as TicketActivity from "../activity/TicketActivity"
import {
  moveTicketReferences,
  moveUnsharedAttachments
} from "../attachments/references"
import { moveTicketComments } from "../comments/commentRows"
import * as Groups from "../groups/Groups"
import { lockTickets, moveTicketInbox } from "../inbox/inboxEntries"
import * as Library from "../library/Library"
import { moveTicketPins } from "../pins/pinRows"
import { moveTicketImportReferences } from "../projects/importReferences"
import * as ProjectDocs from "../projects/ProjectDocs"
import * as ProjectMembers from "../projects/ProjectMembers"
import * as Projects from "../projects/Projects"
import { readProjectDocument } from "../projects/readProjectDocument"
import { statusOrder } from "../projects/statusOrder"
import { moveTicketSubscriptions } from "../subscriptions/subscriptionRows"
import { compareByRank, ranksBetween } from "./ranks"
import * as TicketDocs from "./TicketDocs"
import * as TicketDocumentLock from "./ticketDocumentLock"
import * as TicketIndex from "./TicketIndex"
import { type TicketReadError } from "./ticketPresentation"
import type { TicketProject } from "./ticketProject"
import * as TicketView from "./TicketView"

const makeTicketId = Schema.decodeUnknownSync(TicketId)
const makeOptionalTicketId = (id: string | undefined) =>
  id === undefined ? undefined : makeTicketId(id)
const makeTicketStatus = Schema.decodeSync(TicketStatus)
const makeSlug = Schema.decodeSync(Slug)

export class TicketMoves extends Context.Service<
  TicketMoves,
  Readonly<{
    move: (
      id: string,
      input: MoveTicketInput
    ) => Effect.Effect<
      MoveTicketResult,
      | TicketChanged
      | TicketMoveRejected
      | UnknownStatus
      | Forbidden
      | TicketReadError,
      ProjectScope | ActivityActor | CurrentUser
    >
  }>
>()("@pp/server-core/tickets/TicketMoves") {}

const withoutGitLink = (document: TicketDocs.TicketDocument) => ({
  ...document,
  branch: null,
  branchAutoLinkDisabled: undefined,
  pr: null,
  prState: null,
  prDraft: undefined,
  prBase: undefined,
  lastTransitionedPr: null,
  stack: undefined,
  ignoredBranches: undefined
})

const make = Effect.gen(function* () {
  const ticketDocs = yield* TicketDocs.TicketDocs
  const ticketActivity = yield* TicketActivity.TicketActivity
  const ticketIndex = yield* TicketIndex.TicketIndex
  const { childIds, readTicket } = yield* TicketView.TicketView
  const {
    withTicketDocumentLock,
    withTicketDocumentLocks,
    withTicketRanksLock,
    withTicketWriteLocks
  } = yield* TicketDocumentLock.TicketDocumentLock
  const projects = yield* Projects.Projects
  const projectMembers = yield* ProjectMembers.ProjectMembers
  const projectDocs = yield* ProjectDocs.ProjectDocs
  const groups = yield* Groups.Groups
  const library = yield* Library.Library
  const access = yield* Access.Access
  const db = yield* Db

  const moveDestinationOf = Effect.fnUntraced(function* (
    source: ProjectScope["Service"],
    destination: ProjectScope["Service"]
  ) {
    const [
      statuses,
      types,
      tags,
      memberIds,
      sourceDoc,
      destinationDoc,
      projectKey
    ] = yield* Effect.all(
      [
        db
          .select({ slug: schema.projectStatus.slug })
          .from(schema.projectStatus)
          .where(eq(schema.projectStatus.projectId, destination.projectId))
          .orderBy(...statusOrder)
          .pipe(Effect.orDie),
        library.typeKeys(destination.orgSlug, destination.slug),
        db.query.projectTag
          .findMany({
            columns: { name: true },
            where: { projectId: destination.projectId }
          })
          .pipe(Effect.orDie),
        projectMembers.memberIds(),
        readProjectDocument({ db, docs: projectDocs, project: source }),
        readProjectDocument({ db, docs: projectDocs, project: destination }),
        projects.key()
      ],
      { concurrency: 7 }
    ).pipe(Effect.provideService(ProjectScope, destination))
    const sameRepository =
      sourceDoc.github !== null &&
      destinationDoc.github !== null &&
      sourceDoc.github.repoOwner.toLowerCase() ===
        destinationDoc.github.repoOwner.toLowerCase() &&
      sourceDoc.github.repoName.toLowerCase() ===
        destinationDoc.github.repoName.toLowerCase()
    return {
      projectKey,
      sameRepository,
      plan: {
        statuses: statuses.map((row) => row.slug),
        types,
        tags: tags.map((row) => row.name),
        memberIds,
        estimation: destinationDoc.estimation
      } satisfies MoveDestination
    }
  })

  const reserveFreeTicketId = (
    project: TicketProject,
    projectKey: ProjectKey
  ) =>
    Effect.gen(function* () {
      while (true) {
        const candidate = makeTicketId(
          `${projectKey}-${yield* ticketIndex.reserveTicketNumber(project)}`
        )
        const taken = yield* ticketDocs
          .readRaw(project.orgSlug, project.slug, candidate)
          .pipe(
            Effect.as(true),
            Effect.catchTag("NotFound", () => Effect.succeed(false))
          )
        if (!taken) return candidate
      }
    })

  const moveTicketRows = (
    source: TicketProject,
    destination: TicketProject,
    moved: ReadonlyArray<MovedTicket>,
    mentions: MoveMentionContext,
    historyHashes: ReadonlyMap<string, string>
  ) =>
    db
      .transaction(() =>
        Effect.gen(function* () {
          yield* lockTickets(
            db,
            source.projectId,
            moved.map(({ from }) => from)
          )
          for (const ids of moved) {
            const from = { projectId: source.projectId, ticketId: ids.from }
            const to = { projectId: destination.projectId, ticketId: ids.to }
            yield* moveTicketImportReferences(from, to, mentions)
            yield* moveTicketReferences(from, to)
            yield* moveTicketComments(from, to)
            yield* moveTicketActivity(from, to, historyHashes)
            yield* moveTicketSubscriptions(from, to)
            yield* moveTicketInbox(from, to)
            yield* moveTicketPins(from, to)
          }
          yield* moveUnsharedAttachments(
            source.projectId,
            destination.projectId,
            moved.map(({ to }) => to)
          )
        }).pipe(Effect.provideService(Db, db))
      )
      .pipe(Effect.orDie)

  const repointMentionsOfMovedTickets = (
    source: TicketProject,
    context: MoveMentionContext
  ) =>
    Effect.gen(function* () {
      const ids = yield* ticketDocs.listIds(source.orgSlug, source.slug)
      const needles = [...context.moved.keys()].flatMap((id) => [
        `](${formatMentionHref("ticket", id)})`,
        `](${formatMentionHref("comment", id)}/`,
        `](${formatMentionHref("comment", `${source.slug}/${id}`)}/`
      ])
      yield* Effect.forEach(
        ids,
        (id) =>
          Effect.gen(function* () {
            const raw = yield* ticketDocs.readRaw(
              source.orgSlug,
              source.slug,
              id
            )
            if (!needles.some((needle) => raw.content.includes(needle))) return
            yield* withTicketDocumentLock(
              source.orgSlug,
              source.slug,
              id,
              ticketDocs.update(
                source,
                id,
                (existing) => {
                  const body = rewriteMentionsOfMovedTickets(
                    existing.body,
                    context,
                    source.slug
                  )
                  const commentsRegion = rewriteMentionsOfMovedTickets(
                    existing.commentsRegion,
                    context,
                    source.slug
                  )
                  return Effect.succeed(
                    body === existing.body &&
                      commentsRegion === existing.commentsRegion
                      ? existing
                      : { ...existing, body, commentsRegion }
                  )
                },
                { silent: true }
              )
            )
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logError("move: repointing a mention failed", {
                orgSlug: source.orgSlug,
                slug: source.slug,
                ticketId: id,
                cause
              })
            )
          ),
        { concurrency: 8, discard: true }
      )
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logError("move: repointing mentions failed", cause)
      )
    )

  const move = Effect.fn("TicketMoves.move")(function* (
    id: string,
    input: MoveTicketInput
  ) {
    const source = yield* ProjectScope
    const { orgSlug, userId } = source
    if (input.toProject === source.slug) {
      return yield* new TicketMoveRejected({ kind: "same_project" })
    }
    const destination = yield* access.project(orgSlug, input.toProject)
    if (!destination.permissions.can({ ticket: ["create"] })) {
      return yield* new Forbidden()
    }
    const { projectKey, sameRepository, plan } = yield* moveDestinationOf(
      source,
      destination
    )
    if (plan.statuses.length === 0) {
      return yield* new TicketMoveRejected({ kind: "destination_no_statuses" })
    }
    if (input.status !== undefined && !plan.statuses.includes(input.status)) {
      return yield* new UnknownStatus({ status: input.status })
    }

    const rootId = makeTicketId(id)
    const root = yield* readTicket(source, id)
    const children = yield* childIds(source, userId, id)
    if (isEpic(root) && children.length > 0) {
      return yield* new TicketMoveRejected({ kind: "epic_has_tickets" })
    }
    const sourceIds = [rootId, ...children.map((child) => makeTicketId(child))]

    const result = yield* withTicketRanksLock(
      destination.orgSlug,
      destination.slug,
      withTicketDocumentLocks(
        source.orgSlug,
        source.slug,
        sourceIds,
        Effect.gen(function* () {
          const originals = yield* Effect.forEach(sourceIds, (sourceId) =>
            ticketDocs.read(orgSlug, source.slug, sourceId)
          )
          const childrenNow = yield* childIds(source, userId, id)
          if (
            childrenNow.length !== children.length ||
            childrenNow.some((child) => !children.includes(child))
          ) {
            return yield* new TicketChanged({ kind: "move_ticket_changed" })
          }
          if (isEpic(originals[0]) && children.length > 0) {
            return yield* new TicketMoveRejected({ kind: "epic_has_tickets" })
          }
          const fieldsOf = originals.map((original) =>
            planTicketMove(
              original,
              plan,
              original.id === rootId ? input.status : undefined
            )
          )
          const moved: Array<MovedTicket> = []
          for (const [index, original] of originals.entries()) {
            const { dropped } = fieldsOf[index]
            moved.push({
              from: original.id,
              to: yield* reserveFreeTicketId(destination, projectKey),
              dropped
            })
          }
          const mentions: MoveMentionContext = {
            fromProject: source.slug,
            toProject: destination.slug,
            moved: new Map(moved.map(({ from, to }) => [from, to]))
          }
          const newIdOf = (sourceId: TicketId | undefined) =>
            sourceId === undefined ? undefined : mentions.moved.get(sourceId)
          const movedAlong = (ids: ReadonlyArray<TicketId> | undefined) =>
            (ids ?? []).flatMap((sourceId) => {
              const next = mentions.moved.get(sourceId)
              return next === undefined ? [] : [makeTicketId(next)]
            })
          const now = yield* DateTime.nowAsDate
          const topRanks = ranksBetween(
            { lower: null, upper: yield* ticketIndex.topRank(destination) },
            originals.length
          )
          const byRank = originals.toSorted(compareByRank)
          const documents = originals.map((original, index) => {
            const fields = fieldsOf[index]
            const linked = sameRepository ? original : withoutGitLink(original)
            return {
              ...linked,
              id: moved[index].to,
              type: fields.type,
              status: makeTicketStatus(fields.status ?? plan.statuses[0]),
              rank: topRanks[byRank.indexOf(original)],
              tags: fields.tags,
              assignees: [...fields.assignees],
              estimate: fields.keepsEstimate ? original.estimate : undefined,
              sprint: undefined,
              parent:
                original.id === rootId
                  ? undefined
                  : makeOptionalTicketId(newIdOf(original.parent)),
              splitFrom: makeOptionalTicketId(newIdOf(original.splitFrom)),
              blockedBy: movedAlong(original.blockedBy),
              relatedTo: movedAlong(original.relatedTo),
              duplicateOf: makeOptionalTicketId(newIdOf(original.duplicateOf)),
              movedFrom: [
                ...(original.movedFrom ?? []),
                formatMovedFrom(source.slug, original.id)
              ],
              updatedBy: userId,
              updatedAt: now,
              body: rewriteMentionsInMovedTicket(original.body, mentions),
              commentsRegion: rewriteMentionsInMovedTicket(
                original.commentsRegion,
                mentions
              )
            } satisfies TicketDocs.TicketDocument
          })

          const historyHashes = yield* ticketActivity.copyDescriptionHistory(
            source,
            destination,
            sourceIds,
            (body) => rewriteMentionsInMovedTicket(body, mentions)
          )

          const created: Array<TicketDocs.TicketDocument> = []
          yield* Effect.forEach(
            documents,
            (document) =>
              ticketDocs
                .create(destination, document, {
                  autoSubscribe: false,
                  onSaved: (saved) => created.push(saved)
                })
                .pipe(
                  Effect.catchTag("TicketIdTaken", () =>
                    Effect.fail(new TicketChanged({ kind: "move_id_taken" }))
                  )
                ),
            { discard: true }
          ).pipe(
            Effect.andThen(
              Effect.forEach(
                sourceIds,
                (sourceId) =>
                  groups.removeTicketFromAllGroups(source, sourceId),
                { discard: true }
              )
            ),
            Effect.andThen(
              moveTicketRows(
                source,
                destination,
                moved,
                mentions,
                historyHashes
              )
            ),
            Effect.onError(() =>
              Effect.forEach(
                created,
                (document) => ticketDocs.discard(destination, document.id),
                { discard: true }
              )
            )
          )

          yield* Effect.forEach(
            documents,
            (document, index) =>
              ticketActivity.record(
                orgSlug,
                destination.slug,
                {
                  kind: "ticket",
                  id: document.id,
                  content: TicketDocs.ticketFileContent(document)
                },
                [
                  {
                    ticketId: document.id,
                    change: {
                      kind: "moved" as const,
                      fromProject: source.slug,
                      fromId: moved[index].from
                    }
                  }
                ],
                null,
                Effect.void
              ),
            { discard: true }
          ).pipe(
            Effect.catchCause((cause) =>
              Effect.logError("move: recording the move failed", {
                orgSlug,
                from: source.slug,
                to: destination.slug,
                moved,
                cause
              })
            )
          )
          yield* Effect.forEach(
            originals,
            (original) =>
              ticketDocs.discard(source, original.id, { writeLockHeld: true }),
            { discard: true }
          )

          return { moved, mentions }
        }).pipe(
          (effect) =>
            groups.withSprints(() =>
              withTicketWriteLocks(orgSlug, source.slug, sourceIds, effect)
            ),
          Effect.uninterruptible
        )
      )
    )

    yield* repointMentionsOfMovedTickets(source, result.mentions)

    return {
      projectSlug: makeSlug(destination.slug),
      id: result.moved[0].to,
      moved: result.moved
    } satisfies MoveTicketResult
  })

  return TicketMoves.of({ move })
})

export const layer = Layer.effect(TicketMoves, make)
