import { Db } from "@pp/db"
import { sidebarPin } from "@pp/db/schema"
import { and, eq, inArray, isNull, type SQL, sql } from "drizzle-orm"
import * as Effect from "effect/Effect"
import { generateKeyBetween } from "fractional-indexing"

import type { TicketRef } from "../tickets/ticketRef"

export const removeTicketPins = (projectId: string, ticketId: string) =>
  Effect.flatMap(Db, (db) =>
    db
      .delete(sidebarPin)
      .where(
        and(
          eq(sidebarPin.projectId, projectId),
          eq(sidebarPin.kind, "ticket"),
          eq(sidebarPin.ref, ticketId)
        )
      )
  )

export const removeViewPins = (projectId: string, key: string) =>
  Effect.flatMap(Db, (db) =>
    db
      .delete(sidebarPin)
      .where(
        and(
          eq(sidebarPin.projectId, projectId),
          eq(sidebarPin.kind, "view"),
          eq(sidebarPin.ref, key)
        )
      )
  )

const inProject = (projectId: string | null) =>
  projectId === null
    ? isNull(sidebarPin.projectId)
    : eq(sidebarPin.projectId, projectId)

const movePins = (
  pinned: SQL | undefined,
  among: SQL | undefined,
  to: Pick<typeof sidebarPin.$inferSelect, "projectId" | "ref">
) =>
  Effect.gen(function* () {
    const db = yield* Db
    const pins = yield* db
      .select({ userId: sidebarPin.userId })
      .from(sidebarPin)
      .where(pinned)
    if (pins.length === 0) return
    const tops = yield* db
      .select({
        userId: sidebarPin.userId,
        orderKey: sql<string>`min(${sidebarPin.orderKey} collate "C")`
      })
      .from(sidebarPin)
      .where(
        and(
          among,
          inArray(
            sidebarPin.userId,
            pins.map(({ userId }) => userId)
          )
        )
      )
      .groupBy(sidebarPin.userId)
    const topOf = new Map(tops.map((top) => [top.userId, top.orderKey]))
    for (const { userId } of pins)
      yield* db
        .update(sidebarPin)
        .set({
          ...to,
          orderKey: generateKeyBetween(null, topOf.get(userId) ?? null)
        })
        .where(and(pinned, eq(sidebarPin.userId, userId)))
  })

export const moveTicketPins = (from: TicketRef, to: TicketRef) =>
  movePins(
    and(
      eq(sidebarPin.projectId, from.projectId),
      eq(sidebarPin.kind, "ticket"),
      eq(sidebarPin.ref, from.ticketId)
    ),
    eq(sidebarPin.projectId, to.projectId),
    { projectId: to.projectId, ref: to.ticketId }
  )

export const moveDocPins = (input: {
  readonly organizationId: string
  readonly docIds: ReadonlyArray<string>
  readonly from: string | null
  readonly to: string | null
}) =>
  Effect.gen(function* () {
    if (input.from === input.to) return
    const db = yield* Db
    const inOrg = eq(sidebarPin.organizationId, input.organizationId)
    const isDoc = and(inOrg, eq(sidebarPin.kind, "doc"))
    yield* db
      .delete(sidebarPin)
      .where(
        and(
          isDoc,
          inArray(sidebarPin.ref, [...input.docIds]),
          inProject(input.to)
        )
      )
    for (const id of input.docIds)
      yield* movePins(
        and(isDoc, eq(sidebarPin.ref, id), inProject(input.from)),
        and(inOrg, inProject(input.to)),
        { projectId: input.to, ref: id }
      )
  })
