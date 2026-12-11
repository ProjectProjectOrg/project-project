import { Db } from "@pp/db"
import {
  organization,
  organizationIntegration,
  projectIntegrationLink,
  projectIntegrationEvent,
  projectIndex,
  ticketActivity,
  ticketActivityOutbox,
  type StagedInbox,
  type TicketActivityOutboxRow
} from "@pp/db/schema"
import {
  ProjectEvent,
  activityActorUserId,
  ActivityActor,
  GIT_ACTIVITY_KINDS,
  ProjectScope,
  TicketActivityChange,
  type ActivityCause
} from "@pp/shared"
import {
  and,
  desc,
  eq,
  inArray,
  lt,
  ne,
  notInArray,
  or,
  sql
} from "drizzle-orm"
import * as Context from "effect/Context"
import * as Crypto from "effect/Crypto"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"

import { stageInbox, type InboxNotice } from "../inbox/events"
import {
  applyInbox,
  lockTickets,
  removeTicketInbox
} from "../inbox/inboxEntries"
import { contentHash } from "../markdown/fileContent"
import * as Markdown from "../markdown/Markdown"
import { removeTicketPins } from "../pins/pinRows"
import { notifyProjectChange } from "../projects/projectChange"
import type { SubscriptionIntent } from "../subscriptions/intents"
import {
  applySubscriptions,
  removeTicketSubscriptions,
  stageSubscriptions,
  type StagedSubscription
} from "../subscriptions/subscriptionRows"
import { actorColumns, actorOf, type StoredActor } from "./actorRow"
import type { TicketScopedChange } from "./changes"
import {
  coalesceDescriptionRevisions,
  MAX_RETAINED_REVISIONS_PER_TICKET
} from "./coalesce"

export type ActivityDocument = Readonly<{
  kind: "ticket" | "group"
  id: string
  content: string | null
}>

export type StoredTicketActivity = Readonly<{
  id: string
  seq: number
  occurredAt: Date
  actor: StoredActor
  cause: ActivityCause | null
  change: TicketActivityChange
}>

export type RecordEffects = Readonly<{
  subscriptions?: ReadonlyArray<SubscriptionIntent>
  notices?: ReadonlyArray<InboxNotice>
  finished?: ReadonlySet<string> | null
  statusBefore?: string
  touched?: boolean
  commentsChanged?: boolean
  settleLater?: boolean
}>

export type ActivityPageCursor = Readonly<{ occurredAt: Date; seq: number }>

export class TicketActivity extends Context.Service<
  TicketActivity,
  Readonly<{
    record: <A, E, R>(
      orgSlug: string,
      slug: string,
      document: ActivityDocument,
      changes: ReadonlyArray<TicketScopedChange>,
      cause: ActivityCause | null,
      write: Effect.Effect<A, E, R>,
      events?: ReadonlyArray<ProjectEvent>,
      effects?: RecordEffects
    ) => Effect.Effect<A, E, R | ActivityActor>
    recover: () => Effect.Effect<void>
    release: (
      orgSlug: string,
      slug: string,
      document: Pick<ActivityDocument, "kind" | "id">,
      outcome: "commit" | "discard"
    ) => Effect.Effect<void>
    removeTicket: (
      orgSlug: string,
      slug: string,
      ticketId: string
    ) => Effect.Effect<void>
    page: (
      projectId: string,
      ticketId: string,
      before: ActivityPageCursor | null,
      limit: number,
      includeGit: boolean
    ) => Effect.Effect<ReadonlyArray<StoredTicketActivity>>
    descriptionEdits: (
      projectId: string,
      ticketIds: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlyArray<StoredTicketActivity>>
    copyDescriptionHistory: (
      source: Readonly<{ projectId: string; orgSlug: string; slug: string }>,
      destination: Readonly<{ orgSlug: string; slug: string }>,
      ticketIds: ReadonlyArray<string>,
      rewrite?: (body: string) => string
    ) => Effect.Effect<ReadonlyMap<string, string>, Markdown.MarkdownError>
    descriptionSnapshotTexts: (
      project: Readonly<{ projectId: string; orgSlug: string; slug: string }>,
      ticketId: string
    ) => Effect.Effect<ReadonlyArray<string>>
    pruneDescriptionHistory: (
      orgSlug: string,
      slug: string,
      ticketId: string
    ) => Effect.Effect<void>
  }>
>()("@pp/server-core/activity/TicketActivity") {}

const ABSENT = "absent"

const documentHash = (content: string | null) =>
  content === null ? ABSENT : contentHash(content)

const encodeEvent = Schema.encodeSync(ProjectEvent)

type IntegrationEventRow =
  (typeof ticketActivityOutbox.$inferSelect)["integrationEvents"][number]

const encodeChange = Schema.encodeSync(TicketActivityChange)
const decodeChange = Schema.decodeUnknownSync(TicketActivityChange)

const storedActivityOf = (row: typeof ticketActivity.$inferSelect) =>
  ({
    id: row.id,
    seq: row.seq,
    occurredAt: row.occurredAt,
    actor: actorOf(row),
    cause: row.cause,
    change: decodeChange(row.change)
  }) satisfies StoredTicketActivity

const olderThan = (cursor: ActivityPageCursor) =>
  or(
    lt(ticketActivity.occurredAt, cursor.occurredAt),
    and(
      eq(ticketActivity.occurredAt, cursor.occurredAt),
      lt(ticketActivity.seq, cursor.seq)
    )
  )

const make = Effect.gen(function* () {
  const db = yield* Db
  const markdown = yield* Markdown.Markdown
  const crypto = yield* Crypto.Crypto
  const newId = crypto.randomUUIDv7().pipe(Effect.orDie)

  const projectIdOf = (orgSlug: string, slug: string) =>
    Effect.flatMap(Effect.serviceOption(ProjectScope), (scope) =>
      Option.isSome(scope) &&
      scope.value.orgSlug === orgSlug &&
      scope.value.slug === slug
        ? Effect.succeed<string | null>(scope.value.projectId)
        : lookupProjectId(orgSlug, slug)
    )

  const lookupProjectId = (orgSlug: string, slug: string) =>
    db
      .select({ id: projectIndex.id })
      .from(projectIndex)
      .innerJoin(organization, eq(organization.id, projectIndex.organizationId))
      .where(and(eq(organization.slug, orgSlug), eq(projectIndex.slug, slug)))
      .limit(1)
      .pipe(
        Effect.orDie,
        Effect.map((rows) => rows[0]?.id ?? null)
      )

  const discard = (batchId: string) =>
    db
      .delete(ticketActivityOutbox)
      .where(eq(ticketActivityOutbox.batchId, batchId))
      .pipe(Effect.orDie, Effect.asVoid)

  const commit = (
    batchId: string,
    projectId: string,
    rows: ReadonlyArray<TicketActivityOutboxRow>,
    integrationEvents: ReadonlyArray<IntegrationEventRow>,
    subscriptions: ReadonlyArray<StagedSubscription>,
    inbox: StagedInbox | null
  ) =>
    db.transaction(() =>
      Effect.gen(function* () {
        const claimed = yield* db
          .delete(ticketActivityOutbox)
          .where(eq(ticketActivityOutbox.batchId, batchId))
          .returning({ batchId: ticketActivityOutbox.batchId })
        if (claimed.length === 0) return
        yield* applySubscriptions(projectId, subscriptions).pipe(
          Effect.provideService(Db, db)
        )
        yield* applyInbox(projectId, inbox).pipe(Effect.provideService(Db, db))
        if (rows.length > 0)
          yield* db
            .insert(ticketActivity)
            .values(
              rows.map((row) => ({
                ...row,
                occurredAt: DateTime.toDate(DateTime.makeUnsafe(row.occurredAt))
              }))
            )
            .onConflictDoNothing()
        if (integrationEvents.length > 0) {
          const active = yield* db
            .select({ id: projectIntegrationLink.id })
            .from(projectIntegrationLink)
            .innerJoin(
              organizationIntegration,
              eq(
                organizationIntegration.id,
                projectIntegrationLink.organizationIntegrationId
              )
            )
            .where(
              and(
                inArray(
                  projectIntegrationLink.id,
                  integrationEvents.map((item) => item.linkId)
                ),
                eq(projectIntegrationLink.status, "active"),
                eq(organizationIntegration.status, "active")
              )
            )
          const activeIds = new Set(active.map((link) => link.id))
          const deliveries = integrationEvents.flatMap((item) =>
            activeIds.has(item.linkId)
              ? [
                  {
                    id: item.id,
                    projectIntegrationLinkId: item.linkId,
                    payload: item.event,
                    actorId: item.actorId
                  }
                ]
              : []
          )
          if (deliveries.length > 0)
            yield* db
              .insert(projectIntegrationEvent)
              .values(deliveries)
              .onConflictDoNothing()
        }
      })
    )

  type PendingBatch = Pick<
    typeof ticketActivityOutbox.$inferSelect,
    | "batchId"
    | "projectId"
    | "contentHash"
    | "integrationEvents"
    | "rows"
    | "subscriptions"
    | "inbox"
  >

  const settle = (batch: PendingBatch, content: string | null) =>
    documentHash(content) === batch.contentHash
      ? commit(
          batch.batchId,
          batch.projectId,
          batch.rows,
          batch.integrationEvents,
          batch.subscriptions,
          batch.inbox
        ).pipe(Effect.orDie, Effect.as(true))
      : discard(batch.batchId).pipe(Effect.as(false))

  const readDocument = (
    orgSlug: string,
    slug: string,
    kind: ActivityDocument["kind"],
    id: string
  ) =>
    (kind === "ticket"
      ? markdown.readTicketFileRaw(orgSlug, slug, id)
      : markdown.readGroupFileRaw(orgSlug, slug, id)
    ).pipe(
      Effect.map((file) => file.content),
      Effect.catchTag("NotFound", () => Effect.succeed(null))
    )

  const settlePending = (
    orgSlug: string,
    slug: string,
    projectId: string,
    document: ActivityDocument
  ) =>
    Effect.gen(function* () {
      const pending = yield* db
        .select({
          batchId: ticketActivityOutbox.batchId,
          projectId: ticketActivityOutbox.projectId,
          contentHash: ticketActivityOutbox.contentHash,
          integrationEvents: ticketActivityOutbox.integrationEvents,
          rows: ticketActivityOutbox.rows,
          subscriptions: ticketActivityOutbox.subscriptions,
          inbox: ticketActivityOutbox.inbox
        })
        .from(ticketActivityOutbox)
        .where(
          and(
            eq(ticketActivityOutbox.projectId, projectId),
            eq(ticketActivityOutbox.documentKind, document.kind),
            eq(ticketActivityOutbox.documentId, document.id),
            eq(ticketActivityOutbox.held, false)
          )
        )
        .pipe(Effect.orDie)
      if (pending.length === 0) return
      const content = yield* readDocument(
        orgSlug,
        slug,
        document.kind,
        document.id
      ).pipe(Effect.orDie)
      yield* Effect.forEach(pending, (batch) => settle(batch, content), {
        discard: true
      })
    })

  const record = Effect.fn("TicketActivity.record")(function* <A, E, R>(
    orgSlug: string,
    slug: string,
    document: ActivityDocument,
    changes: ReadonlyArray<TicketScopedChange>,
    cause: ActivityCause | null,
    write: Effect.Effect<A, E, R>,
    requested: ReadonlyArray<ProjectEvent> = [],
    effects: RecordEffects = {}
  ) {
    const projectId = yield* projectIdOf(orgSlug, slug)
    if (projectId === null) return yield* write
    const change: Parameters<typeof notifyProjectChange>[1] | null =
      document.kind === "group"
        ? { kind: "sprints", id: document.id }
        : effects.commentsChanged === true
          ? { kind: "comments", id: document.id }
          : null
    const written =
      change === null
        ? write
        : Effect.tap(write, () =>
            db
              .execute(notifyProjectChange(projectId, change))
              .pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("project change notification failed", cause)
                )
              )
          )
    const [, subscriptions] = yield* Effect.all(
      [
        settlePending(orgSlug, slug, projectId, document),
        requested.length === 0
          ? Effect.succeed([])
          : db
              .select({
                id: projectIntegrationLink.id,
                events: projectIntegrationLink.subscribedEvents
              })
              .from(projectIntegrationLink)
              .innerJoin(
                organizationIntegration,
                eq(
                  organizationIntegration.id,
                  projectIntegrationLink.organizationIntegrationId
                )
              )
              .where(
                and(
                  eq(projectIntegrationLink.projectId, projectId),
                  eq(projectIntegrationLink.status, "active"),
                  eq(organizationIntegration.status, "active")
                )
              )
              .pipe(Effect.orDie)
      ],
      { concurrency: 2 }
    )
    const selected = subscriptions.flatMap((subscription) =>
      requested
        .filter((event) =>
          subscription.events.some((kind) => kind === event.kind)
        )
        .map((event) => ({ linkId: subscription.id, event }))
    )
    const intents = effects.subscriptions ?? []
    const notices = effects.notices ?? []
    if (
      changes.length === 0 &&
      selected.length === 0 &&
      intents.length === 0 &&
      notices.length === 0 &&
      effects.touched !== true
    )
      return yield* written
    const actor = yield* ActivityActor
    const occurredAt = DateTime.formatIso(yield* DateTime.now)
    const inbox =
      document.kind === "ticket"
        ? stageInbox({
            ticketId: document.id,
            occurredAt,
            actor,
            cause,
            changes,
            notices,
            finished: effects.finished ?? null,
            statusBefore: effects.statusBefore ?? null,
            touched: effects.touched === true
          })
        : null
    const rows: ReadonlyArray<TicketActivityOutboxRow> = yield* Effect.forEach(
      changes,
      (entry) =>
        Effect.map(newId, (id) => ({
          id,
          projectId,
          ticketId: entry.ticketId,
          occurredAt,
          ...actorColumns(
            (entry.cause ?? cause) === "git_automation"
              ? ActivityActor.system("github")
              : actor
          ),
          cause: entry.cause ?? cause,
          change: encodeChange(entry.change)
        }))
    )
    const integrationEvents: ReadonlyArray<IntegrationEventRow> =
      yield* Effect.forEach(selected, ({ linkId, event }) =>
        Effect.map(newId, (id) => ({
          id,
          linkId,
          event: encodeEvent(event),
          actorId: activityActorUserId(actor)
        }))
      )
    const staged = stageSubscriptions(intents)
    const batchId = yield* newId
    yield* db
      .insert(ticketActivityOutbox)
      .values({
        batchId,
        projectId,
        documentKind: document.kind,
        documentId: document.id,
        contentHash: documentHash(document.content),
        rows,
        integrationEvents,
        subscriptions: staged,
        inbox,
        held: effects.settleLater === true
      })
      .pipe(Effect.orDie)
    return yield* Effect.gen(function* () {
      const result = yield* written.pipe(Effect.onError(() => discard(batchId)))
      if (effects.settleLater === true) return result
      yield* commit(
        batchId,
        projectId,
        rows,
        integrationEvents,
        staged,
        inbox
      ).pipe(
        Effect.retry({
          times: 3,
          schedule: Schedule.exponential("50 millis")
        }),
        Effect.catchCause((failure) =>
          Effect.logError(
            "ticket activity commit failed; boot recovery will settle it",
            { batchId, failure }
          )
        )
      )
      return result
    }).pipe(Effect.uninterruptible)
  })

  const recover = Effect.fn("TicketActivity.recover")(function* () {
    const pending = yield* db
      .select({
        batchId: ticketActivityOutbox.batchId,
        documentKind: ticketActivityOutbox.documentKind,
        documentId: ticketActivityOutbox.documentId,
        contentHash: ticketActivityOutbox.contentHash,
        projectId: ticketActivityOutbox.projectId,
        integrationEvents: ticketActivityOutbox.integrationEvents,
        rows: ticketActivityOutbox.rows,
        subscriptions: ticketActivityOutbox.subscriptions,
        inbox: ticketActivityOutbox.inbox,
        orgSlug: organization.slug,
        slug: projectIndex.slug
      })
      .from(ticketActivityOutbox)
      .innerJoin(
        projectIndex,
        eq(projectIndex.id, ticketActivityOutbox.projectId)
      )
      .innerJoin(organization, eq(organization.id, projectIndex.organizationId))
      .pipe(Effect.orDie)
    let committed = 0
    yield* Effect.forEach(
      pending,
      (batch) =>
        Effect.gen(function* () {
          const content = yield* readDocument(
            batch.orgSlug,
            batch.slug,
            batch.documentKind,
            batch.documentId
          )
          if (yield* settle(batch, content)) committed += 1
        }).pipe(
          Effect.catchCause((failure) =>
            Effect.logError("ticket activity recovery skipped a batch", {
              batchId: batch.batchId,
              failure
            })
          )
        ),
      { discard: true }
    )
    if (pending.length > 0) {
      yield* Effect.logInfo("ticket activity outbox recovered", {
        pending: pending.length,
        committed
      })
    }
  })

  const hashesOfEdits = (edits: ReadonlyArray<StoredTicketActivity>) => [
    ...new Set(
      edits.flatMap(({ change }) =>
        change.kind === "description_edited"
          ? [change.fromHash, change.toHash].filter(
              (hash) => hash !== undefined
            )
          : []
      )
    )
  ]

  const pruneUnreferencedSnapshots = Effect.fnUntraced(function* (
    projectId: string,
    orgSlug: string,
    slug: string,
    candidates: ReadonlyArray<string>,
    excludeTicketId?: string
  ) {
    if (candidates.length === 0) return
    const stillUsedRows = yield* db
      .select({ change: ticketActivity.change })
      .from(ticketActivity)
      .where(
        and(
          eq(ticketActivity.projectId, projectId),
          excludeTicketId === undefined
            ? undefined
            : ne(ticketActivity.ticketId, excludeTicketId),
          eq(
            sql<string>`${ticketActivity.change}->>'kind'`,
            "description_edited"
          ),
          or(
            inArray(sql<string>`${ticketActivity.change}->>'fromHash'`, [
              ...candidates
            ]),
            inArray(sql<string>`${ticketActivity.change}->>'toHash'`, [
              ...candidates
            ])
          )
        )
      )
      .pipe(Effect.orDie)
    const stillUsed = new Set<string>()
    for (const row of stillUsedRows) {
      if (row.change.kind !== "description_edited") continue
      if (row.change.fromHash !== undefined) stillUsed.add(row.change.fromHash)
      if (row.change.toHash !== undefined) stillUsed.add(row.change.toHash)
    }
    const obsolete = candidates.filter((hash) => !stillUsed.has(hash))
    if (obsolete.length > 0)
      yield* markdown
        .removeDescriptionSnapshots(orgSlug, slug, obsolete)
        .pipe(Effect.ignore)
  })

  const removeTicket = Effect.fn("TicketActivity.removeTicket")(function* (
    orgSlug: string,
    slug: string,
    ticketId: string
  ) {
    const projectId = yield* projectIdOf(orgSlug, slug)
    if (projectId === null) return
    const candidates = hashesOfEdits(
      yield* descriptionEdits(projectId, [ticketId])
    )
    yield* db
      .delete(ticketActivity)
      .where(
        and(
          eq(ticketActivity.projectId, projectId),
          eq(ticketActivity.ticketId, ticketId)
        )
      )
      .pipe(Effect.orDie)
    yield* db
      .transaction(() =>
        lockTickets(db, projectId, [ticketId]).pipe(
          Effect.andThen(removeTicketInbox(projectId, ticketId)),
          Effect.andThen(removeTicketSubscriptions(projectId, ticketId)),
          Effect.andThen(removeTicketPins(projectId, ticketId)),
          Effect.provideService(Db, db)
        )
      )
      .pipe(Effect.orDie)
    yield* pruneUnreferencedSnapshots(projectId, orgSlug, slug, candidates)
  })

  const page = Effect.fn("TicketActivity.page")(function* (
    projectId: string,
    ticketId: string,
    before: ActivityPageCursor | null,
    limit: number,
    includeGit: boolean
  ) {
    return yield* db
      .select()
      .from(ticketActivity)
      .where(
        and(
          eq(ticketActivity.projectId, projectId),
          eq(ticketActivity.ticketId, ticketId),
          before === null ? undefined : olderThan(before),
          includeGit
            ? undefined
            : notInArray(sql<string>`${ticketActivity.change}->>'kind'`, [
                ...GIT_ACTIVITY_KINDS
              ])
        )
      )
      .orderBy(desc(ticketActivity.occurredAt), desc(ticketActivity.seq))
      .limit(limit)
      .pipe(
        Effect.orDie,
        Effect.map((rows) => rows.map(storedActivityOf))
      )
  })

  const descriptionEdits = Effect.fn("TicketActivity.descriptionEdits")(
    function* (projectId: string, ticketIds: ReadonlyArray<string>) {
      if (ticketIds.length === 0) return []
      return yield* db
        .select()
        .from(ticketActivity)
        .where(
          and(
            eq(ticketActivity.projectId, projectId),
            inArray(ticketActivity.ticketId, [...ticketIds]),
            eq(
              sql<string>`${ticketActivity.change}->>'kind'`,
              "description_edited"
            )
          )
        )
        .orderBy(desc(ticketActivity.occurredAt), desc(ticketActivity.seq))
        .pipe(
          Effect.orDie,
          Effect.map((rows) => rows.map(storedActivityOf))
        )
    }
  )

  const copyDescriptionHistory = Effect.fn(
    "TicketActivity.copyDescriptionHistory"
  )(function* (
    source: Readonly<{ projectId: string; orgSlug: string; slug: string }>,
    destination: Readonly<{ orgSlug: string; slug: string }>,
    ticketIds: ReadonlyArray<string>,
    rewrite?: (body: string) => string
  ) {
    const edits = yield* descriptionEdits(source.projectId, ticketIds)
    return yield* markdown.copyDescriptionSnapshots(
      source.orgSlug,
      source.slug,
      destination.orgSlug,
      destination.slug,
      hashesOfEdits(edits),
      rewrite
    )
  })

  const descriptionSnapshotTexts = Effect.fn(
    "TicketActivity.descriptionSnapshotTexts"
  )(function* (
    project: Readonly<{ projectId: string; orgSlug: string; slug: string }>,
    ticketId: string
  ) {
    const hashes = hashesOfEdits(
      yield* descriptionEdits(project.projectId, [ticketId])
    )
    const texts = yield* Effect.forEach(
      hashes,
      (hash) =>
        markdown
          .readDescriptionSnapshot(project.orgSlug, project.slug, hash)
          .pipe(Effect.option),
      { concurrency: 16 }
    )
    return texts.flatMap((text) => (Option.isSome(text) ? [text.value] : []))
  })

  const pruneDescriptionHistory = Effect.fn(
    "TicketActivity.pruneDescriptionHistory"
  )(function* (orgSlug: string, slug: string, ticketId: string) {
    const projectId = yield* projectIdOf(orgSlug, slug)
    if (projectId === null) return
    const edits = yield* descriptionEdits(projectId, [ticketId])
    const allHashes = hashesOfEdits(edits)
    if (allHashes.length === 0) return
    const retained = new Set<string>()
    for (const revision of coalesceDescriptionRevisions(edits).slice(
      0,
      MAX_RETAINED_REVISIONS_PER_TICKET
    )) {
      if (revision.fromHash !== null) retained.add(revision.fromHash)
      if (revision.toHash !== null) retained.add(revision.toHash)
    }
    const dropped = allHashes.filter((hash) => !retained.has(hash))
    yield* pruneUnreferencedSnapshots(
      projectId,
      orgSlug,
      slug,
      dropped,
      ticketId
    )
  })

  const release = Effect.fn("TicketActivity.release")(function* (
    orgSlug: string,
    slug: string,
    document: Pick<ActivityDocument, "kind" | "id">,
    outcome: "commit" | "discard"
  ) {
    const projectId = yield* projectIdOf(orgSlug, slug)
    if (projectId === null) return
    const held = yield* db
      .select({
        batchId: ticketActivityOutbox.batchId,
        rows: ticketActivityOutbox.rows,
        integrationEvents: ticketActivityOutbox.integrationEvents,
        subscriptions: ticketActivityOutbox.subscriptions,
        inbox: ticketActivityOutbox.inbox
      })
      .from(ticketActivityOutbox)
      .where(
        and(
          eq(ticketActivityOutbox.projectId, projectId),
          eq(ticketActivityOutbox.documentKind, document.kind),
          eq(ticketActivityOutbox.documentId, document.id),
          eq(ticketActivityOutbox.held, true)
        )
      )
      .pipe(Effect.orDie)
    yield* Effect.forEach(
      held,
      (batch) =>
        (outcome === "commit"
          ? commit(
              batch.batchId,
              projectId,
              batch.rows,
              batch.integrationEvents,
              batch.subscriptions,
              batch.inbox
            )
          : db
              .delete(ticketActivityOutbox)
              .where(eq(ticketActivityOutbox.batchId, batch.batchId))
        ).pipe(
          Effect.retry({
            times: 3,
            schedule: Schedule.exponential("50 millis")
          }),
          Effect.catchCause((failure) =>
            db
              .update(ticketActivityOutbox)
              .set({ held: false })
              .where(eq(ticketActivityOutbox.batchId, batch.batchId))
              .pipe(
                Effect.ignore,
                Effect.andThen(
                  Effect.logError(
                    "held ticket activity release failed; it settles like any pending batch",
                    { batchId: batch.batchId, failure }
                  )
                )
              )
          )
        ),
      { discard: true }
    )
  })

  return TicketActivity.of({
    record,
    recover,
    release,
    removeTicket,
    page,
    descriptionEdits,
    copyDescriptionHistory,
    descriptionSnapshotTexts,
    pruneDescriptionHistory
  })
})

export const layer = Layer.effect(TicketActivity, make)
