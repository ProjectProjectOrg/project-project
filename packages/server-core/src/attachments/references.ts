import type { Db } from "@pp/db"
import { attachmentIndex, attachmentReference } from "@pp/db/schema"
import { and, eq, inArray, sql } from "drizzle-orm"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"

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
