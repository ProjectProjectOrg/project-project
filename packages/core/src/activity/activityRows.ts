import { Db } from "@pp/db"
import { ticketActivity } from "@pp/db/schema"
import { and, eq, sql } from "drizzle-orm"
import * as Effect from "effect/Effect"

import type { TicketRef } from "../tickets/ticketRef"

export const moveTicketActivity = (
  from: TicketRef,
  to: TicketRef,
  historyHashes: ReadonlyMap<string, string>
) =>
  Effect.gen(function* () {
    const db = yield* Db
    yield* db
      .update(ticketActivity)
      .set(to)
      .where(
        and(
          eq(ticketActivity.projectId, from.projectId),
          eq(ticketActivity.ticketId, from.ticketId)
        )
      )
    if (![...historyHashes].some(([before, after]) => before !== after)) return
    const movedHash = (hash: string | undefined) =>
      hash === undefined ? undefined : (historyHashes.get(hash) ?? hash)
    const edits = yield* db
      .select({ id: ticketActivity.id, change: ticketActivity.change })
      .from(ticketActivity)
      .where(
        and(
          eq(ticketActivity.projectId, to.projectId),
          eq(ticketActivity.ticketId, to.ticketId),
          eq(
            sql<string>`${ticketActivity.change}->>'kind'`,
            "description_edited"
          )
        )
      )
    for (const { id, change } of edits) {
      if (change.kind !== "description_edited") continue
      const fromHash = movedHash(change.fromHash)
      const toHash = movedHash(change.toHash)
      if (fromHash === change.fromHash && toHash === change.toHash) continue
      yield* db
        .update(ticketActivity)
        .set({ change: { kind: "description_edited", fromHash, toHash } })
        .where(eq(ticketActivity.id, id))
    }
  })
