import { Db } from "@pp/db"
import {
  inboxEntry,
  projectMember,
  ticketIndex,
  ticketRelationIndex,
  ticketSubscription,
  type StagedInbox,
  type StagedInboxDelivery
} from "@pp/db/schema"
import { and, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"

import type { TicketRef } from "../tickets/ticketRef"
import { deliver, read, resolve, updatesKey, type EntryValue } from "./entries"

type Database = Db["Service"]

export const lockTickets = (
  db: Database,
  projectId: string,
  ticketIds: ReadonlyArray<string>
) =>
  Effect.gen(function* () {
    const keys = [...new Set(ticketIds)].map(
      (ticketId) => `inbox:${projectId}:${ticketId}`
    )
    if (keys.length === 0) return
    const keyArray = sql`array[${sql.join(
      keys.map((key) => sql`${key}`),
      sql`, `
    )}]::text[]`
    yield* db.execute(
      sql`select pg_advisory_xact_lock(hash) from (select distinct hashtext(key) as hash from unnest(${keyArray}) as key) as locks order by hash`
    )
  })

const slot = (userId: string, key: string) => `${userId}\u0000${key}`

type Slot = Readonly<{ userId: string; key: string; value: EntryValue }>

const groupByTicket = <A>(
  rows: ReadonlyArray<A & Readonly<{ ticketId: string }>>
) => {
  const byTicket = new Map<string, Array<A>>()
  for (const row of rows) {
    const current = byTicket.get(row.ticketId)
    if (current === undefined) byTicket.set(row.ticketId, [row])
    else current.push(row)
  }
  return byTicket
}

const loadEntries = (
  db: Database,
  projectId: string,
  ticketIds: ReadonlyArray<string>
) =>
  db
    .select()
    .from(inboxEntry)
    .where(
      and(
        eq(inboxEntry.projectId, projectId),
        inArray(inboxEntry.ticketId, [...ticketIds])
      )
    )
    .pipe(
      Effect.map((rows) => {
        const byTicket = groupByTicket(rows)
        return (ticketId: string) =>
          new Map<string, Slot>(
            (byTicket.get(ticketId) ?? []).map(
              ({
                id: _id,
                projectId: _p,
                ticketId: _t,
                createdAt: _c,
                userId,
                key,
                ...value
              }) => [slot(userId, key), { userId, key, value }]
            )
          )
      })
    )

const subscribersOf = (
  db: Database,
  projectId: string,
  ticketIds: ReadonlyArray<string>
) =>
  db
    .select({
      ticketId: ticketSubscription.ticketId,
      userId: ticketSubscription.userId
    })
    .from(ticketSubscription)
    .where(
      and(
        eq(ticketSubscription.projectId, projectId),
        inArray(ticketSubscription.ticketId, [...ticketIds]),
        eq(ticketSubscription.subscribed, true)
      )
    )
    .pipe(
      Effect.map((rows) => {
        const byTicket = groupByTicket(rows)
        return (ticketId: string) =>
          (byTicket.get(ticketId) ?? []).map((row) => row.userId)
      })
    )

const membersAmong = (
  db: Database,
  projectId: string,
  userIds: ReadonlyArray<string>
) =>
  userIds.length === 0
    ? Effect.succeed(new Set<string>())
    : db
        .select({ userId: projectMember.userId })
        .from(projectMember)
        .where(
          and(
            eq(projectMember.projectId, projectId),
            inArray(projectMember.userId, [...new Set(userIds)])
          )
        )
        .pipe(Effect.map((rows) => new Set(rows.map((row) => row.userId))))

const upsert = (
  db: Database,
  projectId: string,
  byTicket: ReadonlyArray<readonly [string, ReadonlyMap<string, Slot>]>
) => {
  const values = byTicket.flatMap(([ticketId, entries]) =>
    [...entries.values()].map(({ userId, key, value }) =>
      Object.assign({ projectId, ticketId, userId, key }, value)
    )
  )
  return values.length === 0
    ? Effect.void
    : db
        .insert(inboxEntry)
        .values(values)
        .onConflictDoUpdate({
          target: [
            inboxEntry.projectId,
            inboxEntry.ticketId,
            inboxEntry.userId,
            inboxEntry.key
          ],
          set: {
            kind: sql`excluded.kind`,
            state: sql`excluded.state`,
            clearedBy: sql`excluded.cleared_by`,
            resolvedAt: sql`excluded.resolved_at`,
            revision: sql`excluded.revision`,
            readRevision: sql`excluded.read_revision`,
            eventCount: sql`excluded.event_count`,
            latest: sql`excluded.latest`,
            latestAt: sql`excluded.latest_at`,
            commentId: sql`excluded.comment_id`,
            actorKind: sql`excluded.actor_kind`,
            actorUserId: sql`excluded.actor_user_id`,
            actorClientId: sql`excluded.actor_client_id`,
            actorClientName: sql`excluded.actor_client_name`,
            actorSource: sql`excluded.actor_source`,
            readByClientName: sql`excluded.read_by_client_name`
          }
        })
        .pipe(Effect.asVoid)
}

const stillBlocked = (
  db: Database,
  projectId: string,
  waitingIds: ReadonlyArray<string>,
  finishedId: string,
  finished: ReadonlyArray<string>
) =>
  db
    .selectDistinct({ ticketId: ticketRelationIndex.fromTicketId })
    .from(ticketRelationIndex)
    .innerJoin(
      ticketIndex,
      and(
        eq(ticketIndex.projectId, ticketRelationIndex.projectId),
        eq(ticketIndex.ticketId, ticketRelationIndex.toTicketId)
      )
    )
    .where(
      and(
        eq(ticketRelationIndex.projectId, projectId),
        inArray(ticketRelationIndex.fromTicketId, [...waitingIds]),
        eq(ticketRelationIndex.kind, "blocked_by"),
        ne(ticketRelationIndex.toTicketId, finishedId),
        isNull(ticketIndex.archivedAt),
        notInArray(ticketIndex.status, [...finished])
      )
    )
    .pipe(Effect.map((rows) => new Set(rows.map((row) => row.ticketId))))

const deliverTo = (
  entries: ReadonlyMap<string, Slot>,
  changed: Map<string, Slot>,
  userId: string,
  delivery: Omit<StagedInboxDelivery, "userId">,
  at: Date,
  actor: StagedInbox["actor"]
) => {
  const id = slot(userId, delivery.key)
  const current = changed.get(id) ?? entries.get(id) ?? null
  changed.set(id, {
    userId,
    key: delivery.key,
    value: deliver(current?.value ?? null, { ...delivery, at, actor })
  })
}

export const applyInbox = (projectId: string, staged: StagedInbox | null) =>
  Effect.gen(function* () {
    if (staged === null || staged.version !== 2) return
    const db = yield* Db
    const at = DateTime.toDate(DateTime.makeUnsafe(staged.occurredAt))
    const actorUserId = staged.actor.actorUserId ?? null
    const waiting =
      staged.notify && staged.unblockWith !== null
        ? yield* db
            .select({ ticketId: ticketRelationIndex.fromTicketId })
            .from(ticketRelationIndex)
            .where(
              and(
                eq(ticketRelationIndex.projectId, projectId),
                eq(ticketRelationIndex.toTicketId, staged.ticketId),
                eq(ticketRelationIndex.kind, "blocked_by")
              )
            )
        : []
    yield* lockTickets(db, projectId, [
      staged.ticketId,
      ...waiting.map((entry) => entry.ticketId)
    ])
    const entries = (yield* loadEntries(db, projectId, [staged.ticketId]))(
      staged.ticketId
    )
    const changed = new Map<string, Slot>()

    if (staged.resolve.length > 0)
      for (const [id, { userId, key, value }] of entries) {
        const next = resolve(value, key, userId, staged.resolve, at)
        if (next !== value) changed.set(id, { userId, key, value: next })
      }

    if (staged.notify) {
      const members = yield* membersAmong(
        db,
        projectId,
        staged.direct.map((entry) => entry.userId)
      )
      const reached = new Set<string>()
      for (const { userId, ...delivery } of staged.direct) {
        if (userId === actorUserId || !members.has(userId)) continue
        reached.add(userId)
        deliverTo(entries, changed, userId, delivery, at, staged.actor)
      }
      if (staged.subscribers.length > 0)
        for (const userId of (yield* subscribersOf(db, projectId, [
          staged.ticketId
        ]))(staged.ticketId)) {
          if (userId === actorUserId || reached.has(userId)) continue
          for (const event of staged.subscribers)
            deliverTo(
              entries,
              changed,
              userId,
              {
                key: updatesKey,
                event,
                commentId: event.kind === "commented" ? event.commentId : null
              },
              at,
              staged.actor
            )
        }
    }

    if (staged.readBy && actorUserId !== null) {
      const id = slot(actorUserId, updatesKey)
      const current = changed.get(id) ?? entries.get(id)
      if (
        current !== undefined &&
        current.value.latestAt.getTime() <= at.getTime()
      )
        changed.set(id, {
          ...current,
          value: read(
            current.value,
            current.value.revision,
            staged.actor.actorKind === "agent"
              ? (staged.actor.actorClientName ?? null)
              : null
          )
        })
    }

    yield* upsert(db, projectId, [[staged.ticketId, changed]])

    if (!staged.notify || staged.unblockWith === null || waiting.length === 0)
      return
    const blocked = yield* stillBlocked(
      db,
      projectId,
      waiting.map((entry) => entry.ticketId),
      staged.ticketId,
      staged.unblockWith
    )
    const unblockedIds = waiting.flatMap(({ ticketId }) =>
      blocked.has(ticketId) ? [] : [ticketId]
    )
    if (unblockedIds.length === 0) return
    const [entriesOf, subscribersFor] = yield* Effect.all([
      loadEntries(db, projectId, unblockedIds),
      subscribersOf(db, projectId, unblockedIds)
    ])
    const unblocked: Array<readonly [string, ReadonlyMap<string, Slot>]> = []
    for (const ticketId of unblockedIds) {
      const existing = entriesOf(ticketId)
      const waitingChanged = new Map<string, Slot>()
      for (const userId of subscribersFor(ticketId)) {
        if (userId === actorUserId) continue
        deliverTo(
          existing,
          waitingChanged,
          userId,
          {
            key: updatesKey,
            event: { kind: "unblocked", by: staged.ticketId },
            commentId: null
          },
          at,
          staged.actor
        )
      }
      unblocked.push([ticketId, waitingChanged])
    }
    yield* upsert(db, projectId, unblocked)
  })

export const removeTicketInbox = (projectId: string, ticketId: string) =>
  Effect.flatMap(Db, (db) =>
    db
      .delete(inboxEntry)
      .where(
        and(
          eq(inboxEntry.projectId, projectId),
          eq(inboxEntry.ticketId, ticketId)
        )
      )
  )

export const moveTicketInbox = (from: TicketRef, to: TicketRef) =>
  Effect.gen(function* () {
    const db = yield* Db
    yield* db
      .update(inboxEntry)
      .set(to)
      .where(
        and(
          eq(inboxEntry.projectId, from.projectId),
          eq(inboxEntry.ticketId, from.ticketId),
          inArray(
            inboxEntry.userId,
            db
              .select({ userId: projectMember.userId })
              .from(projectMember)
              .where(eq(projectMember.projectId, to.projectId))
          )
        )
      )
    yield* removeTicketInbox(from.projectId, from.ticketId)
  })
