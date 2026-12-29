import { Db } from "@pp/db"
import { attachmentIndex, attachmentReference } from "@pp/db/schema"
import { extractAttachmentRefs } from "@pp/shared"
import {
  and,
  eq,
  exists,
  inArray,
  isNull,
  not,
  notExists,
  sql
} from "drizzle-orm"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"

import type { TicketRef } from "../tickets/ticketRef"

export type AttachmentHolder = Readonly<{
  kind: (typeof attachmentReference.$inferSelect)["holderKind"]
  id: string
}>

export type ReferenceOwner = Readonly<{
  organizationId: string
  projectId: string | null
}>

const inProject = (projectId: string | null) =>
  projectId === null
    ? isNull(attachmentReference.projectId)
    : eq(attachmentReference.projectId, projectId)

const heldByDocs = (organizationId: string, docIds: ReadonlyArray<string>) =>
  and(
    eq(attachmentReference.organizationId, organizationId),
    eq(attachmentReference.holderKind, "doc"),
    inArray(attachmentReference.holderId, [...docIds])
  )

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

export const moveDocReferences = (
  { organizationId, projectId }: ReferenceOwner,
  docIds: ReadonlyArray<string>
) =>
  Effect.flatMap(Db, (db) =>
    db
      .update(attachmentReference)
      .set({ projectId })
      .where(heldByDocs(organizationId, docIds))
  )

export const setReferences = Effect.fn("attachments.setReferences")(function* (
  db: Db["Service"],
  { organizationId, projectId }: ReferenceOwner,
  holder: AttachmentHolder,
  attachmentIds: ReadonlyArray<string>
) {
  const ownHolder =
    holder.kind === "doc"
      ? heldByDocs(organizationId, [holder.id])
      : and(
          inProject(projectId),
          eq(attachmentReference.holderKind, holder.kind),
          eq(attachmentReference.holderId, holder.id)
        )
  const existing = yield* db
    .select({
      attachmentId: attachmentReference.attachmentId,
      projectId: attachmentReference.projectId
    })
    .from(attachmentReference)
    .where(ownHolder)
    .pipe(Effect.orDie)
  if (existing.some((row) => row.projectId !== projectId))
    yield* moveDocReferences({ organizationId, projectId }, [holder.id]).pipe(
      Effect.provideService(Db, db),
      Effect.orDie
    )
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
          organizationId,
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
    owner: ReferenceOwner & Readonly<{ orgSlug: string }>,
    holder: AttachmentHolder,
    markdown: string
  ) {
    const referenced = [
      ...new Set(
        extractAttachmentRefs(markdown)
          .filter((ref) => ref.orgSlug === owner.orgSlug)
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
                eq(attachmentIndex.orgSlug, owner.orgSlug),
                inArray(attachmentIndex.id, referenced)
              )
            )
            .pipe(Effect.orDie)
    yield* setReferences(
      db,
      owner,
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
      .returning({
        attachmentId: attachmentReference.attachmentId,
        organizationId: attachmentReference.organizationId
      })
    if (references.length === 0) return
    yield* db
      .insert(attachmentReference)
      .values(
        references.map(({ attachmentId, organizationId }) => ({
          attachmentId,
          organizationId,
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

type AttachmentHome = Pick<
  typeof attachmentIndex.$inferSelect,
  "projectId" | "spaceId"
>

export const moveDocAttachments = (input: {
  readonly organizationId: string
  readonly docIds: ReadonlyArray<string>
  readonly from: AttachmentHome
  readonly to: AttachmentHome
  readonly evenShared: boolean
}) =>
  Effect.flatMap(Db, (db) => {
    const { projectId, spaceId } = input.from
    const moved = heldByDocs(input.organizationId, input.docIds)
    const heldBy = (holders: typeof moved) =>
      db
        .select({ id: attachmentReference.attachmentId })
        .from(attachmentReference)
        .where(
          and(eq(attachmentReference.attachmentId, attachmentIndex.id), holders)
        )
    return db
      .update(attachmentIndex)
      .set(input.to)
      .where(
        and(
          eq(attachmentIndex.organizationId, input.organizationId),
          projectId === null
            ? isNull(attachmentIndex.projectId)
            : eq(attachmentIndex.projectId, projectId),
          spaceId === null
            ? isNull(attachmentIndex.spaceId)
            : eq(attachmentIndex.spaceId, spaceId),
          exists(heldBy(moved)),
          input.evenShared || moved === undefined
            ? undefined
            : notExists(heldBy(not(moved)))
        )
      )
  })
