import { Db } from "@pp/db"
import { commentIndex } from "@pp/db/schema"
import { and, eq } from "drizzle-orm"
import * as Effect from "effect/Effect"

import type { TicketRef } from "../tickets/ticketRef"

export const moveTicketComments = (from: TicketRef, to: TicketRef) =>
  Effect.flatMap(Db, (db) =>
    db
      .update(commentIndex)
      .set(to)
      .where(
        and(
          eq(commentIndex.projectId, from.projectId),
          eq(commentIndex.ticketId, from.ticketId)
        )
      )
  )
