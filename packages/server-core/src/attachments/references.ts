import { Db } from "@pp/db"
import { attachmentIndex, attachmentReference } from "@pp/db/schema"
import { extractAttachmentRefs } from "@pp/shared"
import { and, eq, inArray, notExists, sql } from "drizzle-orm"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"

import type { TicketRef } from "../tickets/ticketRef"

export type AttachmentHolder = Readonly<{
  kind: (typeof attachmentReference.$inferSelect)["holderKind"]
  id: string
}>

export const isReferenced = sql`exists (select 1 from ${attachmentReference} where ${attachmentReference.attachmentId} = ${attachmentIndex.id})`

export const planReferences = (input: {
  readonly referenced: ReadonlySet<string>
  readonly existing: ReadonlyArray<string>
}) => {
  const existing = new Set(input.existing)
  return {
    toAdd: [...input.referenced].filter((id) => !existing.has(id)),
    toRemove: [...existing].filter((id) => !input.referenced.has(id))
  }
}

export const refreshLiveness = Effect.fn("attachments.refreshLiveness")(
  function* (db: Db["Service"], ids: ReadonlyArray<string>) {
    if (ids.length === 0) return { orphaned: 0 }
    const now = yield* DateTime.nowAsDate
    const orphaned = yield* db
      .update(attachmentIndex)
      .set({ status: "orphaned", orphanedAt: now })
      .where(
        and(
          inArray(attachmentIndex.id, [...ids]),
          eq(attachmentIndex.status, "live"),
          sql`not ${isReferenced}`
        )
      )
      .returning({ id: attachmentIndex.id })
      .pipe(Effect.orDie)
    yield* db
      .update(attachmentIndex)
      .set({ status: "live", orphanedAt: null })
      .where(
        and(
          inArray(attachmentIndex.id, [...ids]),
          eq(attachmentIndex.status, "orphaned"),
          isReferenced
        )
      )
      .pipe(Effect.orDie)
    return { orphaned: orphaned.length }
  }
)

export const setReferences = Effect.fn("attachments.setReferences")(function* (
  db: Db["Service"],
  projectId: string,
  holder: AttachmentHolder,
  attachmentIds: ReadonlyArray<string>
) {
  const ownHolder = and(
    eq(attachmentReference.projectId, projectId),
    eq(attachmentReference.holderKind, holder.kind),
    eq(attachmentReference.holderId, holder.id)
  )
  const existing = yield* db
    .select({ attachmentId: attachmentReference.attachmentId })
    .from(attachmentReference)
    .where(ownHolder)
    .pipe(Effect.orDie)
  const plan = planReferences({
    referenced: new Set(attachmentIds),
    existing: existing.map((row) => row.attachmentId)
  })
  if (plan.toRemove.length > 0)
    yield* db
      .delete(attachmentReference)
      .where(
        and(ownHolder, inArray(attachmentReference.attachmentId, plan.toRemove))
      )
      .pipe(Effect.orDie)
  if (plan.toAdd.length > 0)
    yield* db
      .insert(attachmentReference)
      .values(
        plan.toAdd.map((attachmentId) => ({
          attachmentId,
          projectId,
          holderKind: holder.kind,
          holderId: holder.id
        }))
      )
      .onConflictDoNothing()
      .pipe(Effect.orDie)
  yield* refreshLiveness(db, [...plan.toAdd, ...plan.toRemove])
})

export const reconcileMarkdown = Effect.fn("attachments.reconcileMarkdown")(
  function* (
    db: Db["Service"],
    project: Readonly<{ orgSlug: string; projectId: string }>,
    holder: AttachmentHolder,
    markdown: string
  ) {
    const referenced = [
      ...new Set(
        extractAttachmentRefs(markdown)
          .filter((ref) => ref.orgSlug === project.orgSlug)
          .map((ref) => ref.id)
      )
    ]
    const known =
      referenced.length === 0
        ? []
        : yield* db
            .select({ id: attachmentIndex.id })
            .from(attachmentIndex)
            .where(
              and(
                eq(attachmentIndex.orgSlug, project.orgSlug),
                inArray(attachmentIndex.id, referenced)
              )
            )
            .pipe(Effect.orDie)
    yield* setReferences(
      db,
      project.projectId,
      holder,
      known.map((row) => row.id)
    )
  },
  (effect) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logError("attachment reconciliation failed", cause)
      )
    )
)

export const moveTicketReferences = (from: TicketRef, to: TicketRef) =>
  Effect.gen(function* () {
    const db = yield* Db
    const references = yield* db
      .delete(attachmentReference)
      .where(
        and(
          eq(attachmentReference.projectId, from.projectId),
          eq(attachmentReference.holderKind, "ticket"),
          eq(attachmentReference.holderId, from.ticketId)
        )
      )
      .returning({ attachmentId: attachmentReference.attachmentId })
    if (references.length === 0) return
    yield* db
      .insert(attachmentReference)
      .values(
        references.map(({ attachmentId }) => ({
          attachmentId,
          projectId: to.projectId,
          holderKind: "ticket" as const,
          holderId: to.ticketId
        }))
      )
      .onConflictDoNothing()
  })

export const moveUnsharedAttachments = (
  fromProjectId: string,
  toProjectId: string,
  ticketIds: ReadonlyArray<string>
) =>
  Effect.flatMap(Db, (db) =>
    db
      .update(attachmentIndex)
      .set({ projectId: toProjectId })
      .where(
        and(
          eq(attachmentIndex.projectId, fromProjectId),
          inArray(
            attachmentIndex.id,
            db
              .select({ id: attachmentReference.attachmentId })
              .from(attachmentReference)
              .where(
                and(
                  eq(attachmentReference.projectId, toProjectId),
                  eq(attachmentReference.holderKind, "ticket"),
                  inArray(attachmentReference.holderId, [...ticketIds])
                )
              )
          ),
          notExists(
            db
              .select({ id: attachmentReference.attachmentId })
              .from(attachmentReference)
              .where(
                and(
                  eq(attachmentReference.attachmentId, attachmentIndex.id),
                  eq(attachmentReference.projectId, fromProjectId)
                )
              )
          )
        )
      )
  )
