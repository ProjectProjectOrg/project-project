import { Db } from "@pp/db"
import { ticketBranch, ticketIndex, ticketRelationIndex } from "@pp/db/schema"
import { and, eq, notInArray, sql as drizzleSql } from "drizzle-orm"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schedule from "effect/Schedule"
import * as SqlClient from "effect/sql/SqlClient"

import {
  ticketBranchRowsFor,
  ticketIndexRowFor,
  ticketRelationRowsFor
} from "./indexRows"
import type * as TicketDocs from "./TicketDocs"
import * as TicketIndexRepairs from "./TicketIndexRepairs"
import type { TicketProject } from "./ticketProject"

export class TicketIndexWriter extends Context.Service<
  TicketIndexWriter,
  Readonly<{
    upsertTicket: (
      project: TicketProject,
      document: TicketDocs.TicketDocument
    ) => Effect.Effect<void>
    deleteTicket: (
      project: TicketProject,
      ticketId: string
    ) => Effect.Effect<void>
  }>
>()("@pp/core/tickets/TicketIndexWriter") {}

const TICKET_INDEX_PUBLISH_RETRY_BASE = "50 millis"
const TICKET_INDEX_PUBLISH_RETRY_BUDGET = "1 second"

const make = Effect.gen(function* () {
  const db = yield* Db
  const sql = yield* SqlClient.SqlClient
  const repairs = yield* TicketIndexRepairs.TicketIndexRepairs

  const syncTicketBranches = (
    project: TicketProject,
    document: TicketDocs.TicketDocument
  ) =>
    Effect.gen(function* () {
      const rows = ticketBranchRowsFor(project, document)
      const ticket = and(
        eq(ticketBranch.projectId, project.projectId),
        eq(ticketBranch.ticketId, document.id)
      )
      yield* db.delete(ticketBranch).where(
        rows.length === 0
          ? ticket
          : and(
              ticket,
              notInArray(
                ticketBranch.branch,
                rows.map((row) => row.branch)
              )
            )
      )
      if (rows.length === 0) return
      yield* db
        .insert(ticketBranch)
        .values([...rows])
        .onConflictDoUpdate({
          target: [
            ticketBranch.projectId,
            ticketBranch.ticketId,
            ticketBranch.branch
          ],
          set: {
            position: drizzleSql`excluded.position`,
            base: drizzleSql`excluded.base`,
            pr: drizzleSql`excluded.pr`,
            prState: drizzleSql`excluded.pr_state`,
            prDraft: drizzleSql`excluded.pr_draft`,
            landed: drizzleSql`excluded.landed`
          },
          setWhere: drizzleSql`(${ticketBranch.position}, ${ticketBranch.base}, ${ticketBranch.pr}, ${ticketBranch.prState}, ${ticketBranch.prDraft}, ${ticketBranch.landed}) is distinct from (excluded.position, excluded.base, excluded.pr, excluded.pr_state, excluded.pr_draft, excluded.landed)`
        })
    })

  const syncTicketRelations = (
    project: TicketProject,
    document: TicketDocs.TicketDocument
  ) =>
    Effect.gen(function* () {
      const rows = ticketRelationRowsFor(project, document)
      const ticket = and(
        eq(ticketRelationIndex.projectId, project.projectId),
        eq(ticketRelationIndex.fromTicketId, document.id)
      )
      yield* db.delete(ticketRelationIndex).where(
        rows.length === 0
          ? ticket
          : and(
              ticket,
              drizzleSql`(${ticketRelationIndex.toTicketId}, ${ticketRelationIndex.kind}) not in (${drizzleSql.join(
                rows.map((row) => drizzleSql`(${row.toTicketId}, ${row.kind})`),
                drizzleSql`, `
              )})`
            )
      )
      if (rows.length === 0) return
      yield* db
        .insert(ticketRelationIndex)
        .values([...rows])
        .onConflictDoNothing()
    })

  const publishing =
    (project: TicketProject, ticketId: string) =>
    <E, R>(write: Effect.Effect<unknown, E, R>) =>
      write.pipe(
        Effect.asVoid,
        Effect.retry({
          schedule: Schedule.exponential(TICKET_INDEX_PUBLISH_RETRY_BASE).pipe(
            Schedule.upTo({ duration: TICKET_INDEX_PUBLISH_RETRY_BUDGET })
          )
        }),
        Effect.catchCause((cause) =>
          Effect.logError(
            "ticket index publication failed; queued for reconcile",
            cause
          ).pipe(
            Effect.annotateLogs({
              module: "TicketIndexWriter",
              orgSlug: project.orgSlug,
              slug: project.slug,
              projectId: project.projectId,
              ticketId
            }),
            Effect.andThen(repairs.markUnpublished(project))
          )
        )
      )

  const upsertTicket = Effect.fn("TicketIndexWriter.upsertTicket")(function* (
    project: TicketProject,
    document: TicketDocs.TicketDocument
  ) {
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* db
            .insert(ticketIndex)
            .values(ticketIndexRowFor(project, document))
            .onConflictDoUpdate({
              target: [ticketIndex.projectId, ticketIndex.ticketId],
              set: ticketIndexRowFor(project, document)
            })
          yield* syncTicketBranches(project, document)
          yield* syncTicketRelations(project, document)
        })
      )
      .pipe(publishing(project, document.id))
  })

  const deleteTicket = Effect.fn("TicketIndexWriter.deleteTicket")(function* (
    project: TicketProject,
    ticketId: string
  ) {
    return yield* db
      .delete(ticketIndex)
      .where(
        and(
          eq(ticketIndex.projectId, project.projectId),
          eq(ticketIndex.ticketId, ticketId)
        )
      )
      .pipe(publishing(project, ticketId))
  })

  return TicketIndexWriter.of({ upsertTicket, deleteTicket })
})

export const layer = Layer.effect(TicketIndexWriter, make)
