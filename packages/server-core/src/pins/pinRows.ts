import { Db } from "@pp/db"
import { sidebarPin } from "@pp/db/schema"
import { and, eq, inArray, sql } from "drizzle-orm"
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

export const moveTicketPins = (from: TicketRef, to: TicketRef) =>
  Effect.gen(function* () {
    const db = yield* Db
    const pinned = and(
      eq(sidebarPin.projectId, from.projectId),
      eq(sidebarPin.kind, "ticket"),
      eq(sidebarPin.ref, from.ticketId)
    )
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
          eq(sidebarPin.projectId, to.projectId),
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
          projectId: to.projectId,
          ref: to.ticketId,
          orderKey: generateKeyBetween(null, topOf.get(userId) ?? null)
        })
        .where(and(pinned, eq(sidebarPin.userId, userId)))
  })
