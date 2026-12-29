import { Db } from "@pp/db"
import { publishedProject } from "@pp/db/projectVisibility"
import {
  attachmentIndex,
  attachmentReference,
  docSpace,
  projectIndex
} from "@pp/db/schema"
import {
  ATTACHMENT_PAGE_SIZE,
  attachmentMaxBytes,
  isAllowedAttachmentContentType,
  isRasterImageContentType,
  isVideoContentType,
  normalizeContentType,
  type Attachment,
  type AttachmentListParams,
  type AttachmentListPage,
  type AttachmentSort,
  type AttachmentStatusTotals,
  type AttachmentSummary,
  AttachmentNotUploaded,
  AttachmentTooLarge,
  AttachmentTypeRejected,
  type CurrentUser,
  NotFound,
  OrgScope,
  type PrepareAttachmentInput,
  type PrepareAttachmentResult,
  type PrepareDocAttachmentInput,
  type StorageConfigMissing,
  StorageError,
  type StorageNotConnected,
  ProjectScope,
  Forbidden,
  attachmentUrl,
  isAttachmentDeletable,
  type AttachmentRow,
  type AttachmentTicketRef
} from "@pp/shared"
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql
} from "drizzle-orm"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Result from "effect/Result"
import { ulid } from "ulid"

import * as Access from "../access/Access"
import {
  canReadOrgDocs,
  generalSpace,
  personalSpace
} from "../access/docAccess"
import { ensureSpaceId } from "../docs/docLookup"
import { projectInOrg } from "../projects/projectLookup"
import * as OrgStorage from "../storage/OrgStorage"
import * as S3Storage from "../storage/S3Storage"
import {
  type AttachmentHolder,
  isReferenced,
  reconcileMarkdown,
  refreshLiveness
} from "./references"

export const PENDING_TTL_MS = 60 * 60 * 1000

export const DEFAULT_ATTACHMENT_SORT: AttachmentSort = "created_desc"

export interface AttachmentSortPlan {
  readonly column: "createdAt" | "byteSize"
  readonly direction: "asc" | "desc"
}

export const attachmentSortPlan = (sort: AttachmentSort | undefined) => {
  switch (sort ?? DEFAULT_ATTACHMENT_SORT) {
    case "created_asc":
      return { column: "createdAt", direction: "asc" }
    case "size_desc":
      return { column: "byteSize", direction: "desc" }
    case "size_asc":
      return { column: "byteSize", direction: "asc" }
    default:
      return { column: "createdAt", direction: "desc" }
  }
}

export const attachmentServesInline = (input: {
  readonly contentType: string
  readonly download: boolean
}) => !input.download && isRasterImageContentType(input.contentType)

export const attachmentOpensInline = (input: {
  readonly contentType: string
  readonly download: boolean
}) =>
  attachmentServesInline(input) ||
  (!input.download && isVideoContentType(input.contentType))

const PROXIED_URL_SECONDS = 60
const STREAMED_URL_SECONDS = 6 * 60 * 60

export const attachmentSignedUrlSeconds = (contentType: string) =>
  isVideoContentType(contentType) ? STREAMED_URL_SECONDS : PROXIED_URL_SECONDS

export const deriveAttachmentEtag = (
  upstreamEtag: string | null,
  servedRung: number | null
) => {
  if (upstreamEtag === null) return null
  if (servedRung === null) return upstreamEtag
  const trimmed = upstreamEtag.endsWith('"')
    ? upstreamEtag.slice(0, -1)
    : upstreamEtag
  return `${trimmed}-w${servedRung}"`
}

export const DEFAULT_ATTACHMENT_LIMIT = ATTACHMENT_PAGE_SIZE

export const attachmentPageOffset = (page: number | undefined, limit: number) =>
  Math.max(0, ((page ?? 1) - 1) * limit)

export interface DedupeRow {
  readonly id: string
  readonly objectKey: string
  readonly contentHash: string | null
  readonly byteSize: number
  readonly createdAt: Date
}

export interface DedupeRepoint {
  readonly id: string
  readonly fromKey: string
  readonly toKey: string
}

export const planDedupe = (input: {
  readonly rows: ReadonlyArray<DedupeRow>
}) => {
  const groups = new Map<string, Array<DedupeRow>>()
  for (const row of input.rows) {
    if (row.contentHash === null) continue
    const key = `${row.contentHash}:${row.byteSize}`
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }

  const repoints: Array<DedupeRepoint> = []
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const ordered = group.toSorted((left, right) => {
      const byDate = left.createdAt.getTime() - right.createdAt.getTime()
      return byDate === 0 ? left.id.localeCompare(right.id) : byDate
    })
    const canonical = ordered[0]
    for (const row of ordered.slice(1)) {
      if (row.objectKey === canonical.objectKey) continue
      repoints.push({
        id: row.id,
        fromKey: row.objectKey,
        toKey: canonical.objectKey
      })
    }
  }
  return repoints
}

const STATUS_ORDER = ["live", "orphaned", "pending"] as const

export const summarizeAttachments = (
  totals: ReadonlyArray<AttachmentStatusTotals>
) => {
  const byStatus = STATUS_ORDER.flatMap((status) =>
    totals.filter((row) => row.status === status)
  )
  const stored = byStatus.filter((row) => row.status !== "pending")
  return {
    byStatus,
    count: stored.reduce((total, row) => total + row.count, 0),
    bytes: stored.reduce((total, row) => total + row.bytes, 0)
  }
}

export const isServableStatus = (status: "pending" | "live" | "orphaned") =>
  status === "live" || status === "orphaned"

export type AttachmentValidationError = Data.TaggedEnum<{
  type: Readonly<{ contentType: string }>
  size: Readonly<{ maxBytes: number }>
}>
export const AttachmentValidationError =
  Data.taggedEnum<AttachmentValidationError>()

const uploadRejection = (invalid: AttachmentValidationError) =>
  AttachmentValidationError.$match(invalid, {
    type: ({ contentType }) => new AttachmentTypeRejected({ contentType }),
    size: ({ maxBytes }) => new AttachmentTooLarge({ maxBytes })
  })

export const validateUploadRequest = (input: {
  readonly contentType: string
  readonly byteSize?: number
}) => {
  if (!isAllowedAttachmentContentType(input.contentType)) {
    return AttachmentValidationError.type({ contentType: input.contentType })
  }
  const maxBytes = attachmentMaxBytes(input.contentType)
  if (
    input.byteSize !== undefined &&
    (input.byteSize <= 0 || input.byteSize > maxBytes)
  ) {
    return AttachmentValidationError.size({ maxBytes })
  }
  return null
}

export type AttachmentUploadError =
  | NotFound
  | AttachmentTooLarge
  | AttachmentTypeRejected
  | StorageNotConnected
  | StorageConfigMissing
  | StorageError

type UploadInput = Omit<PrepareAttachmentInput, "byteSize"> &
  Readonly<{ byteSize?: number }>

export class Attachments extends Context.Service<
  Attachments,
  Readonly<{
    prepare: (
      input: UploadInput
    ) => Effect.Effect<
      PrepareAttachmentResult,
      AttachmentUploadError,
      ProjectScope
    >
    prepareForDoc: (
      input: PrepareDocAttachmentInput
    ) => Effect.Effect<PrepareAttachmentResult, AttachmentUploadError, OrgScope>
    commit: (
      attachmentId: string
    ) => Effect.Effect<
      Attachment,
      AttachmentUploadError | AttachmentNotUploaded,
      ProjectScope
    >
    commitForDoc: (
      attachmentId: string
    ) => Effect.Effect<
      Attachment,
      AttachmentUploadError | AttachmentNotUploaded,
      OrgScope
    >
    storeBytes: (
      file: Readonly<{
        filename: string
        contentType: string
        bytes: Uint8Array
      }>
    ) => Effect.Effect<
      Attachment,
      AttachmentUploadError | AttachmentNotUploaded,
      ProjectScope
    >
    resolveForServing: (
      orgSlug: string,
      attachmentId: string,
      options?: { readonly download?: boolean }
    ) => Effect.Effect<
      { readonly url: string; readonly contentType: string },
      | Forbidden
      | NotFound
      | StorageNotConnected
      | StorageConfigMissing
      | StorageError,
      CurrentUser
    >
    reconcile: (
      orgSlug: string,
      slug: string,
      holder: AttachmentHolder,
      markdown: string
    ) => Effect.Effect<void>
    orphanProject: <E, R>(
      orgSlug: string,
      slug: string,
      removal: Effect.Effect<void, E, R>
    ) => Effect.Effect<{ readonly orphaned: number }, E, R>
    listForOrg: (
      params: AttachmentListParams
    ) => Effect.Effect<AttachmentListPage, never, OrgScope>
    summarizeForOrg: () => Effect.Effect<AttachmentSummary, never, OrgScope>
    deleteForOrg: (
      attachmentId: string
    ) => Effect.Effect<
      void,
      | Forbidden
      | NotFound
      | StorageNotConnected
      | StorageConfigMissing
      | StorageError,
      OrgScope
    >
    missingIds: (
      orgSlug: string,
      ids: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlyArray<string>>
    reapOnce: () => Effect.Effect<{ readonly deleted: number }>
    dedupeOnce: () => Effect.Effect<{
      readonly hashed: number
      readonly deduped: number
    }>
  }>
>()("@pp/server-core/attachments/Attachments") {}

export const DEDUPE_HASH_BATCH = 200

export const ORPHAN_GRACE_MS = 7 * 24 * 60 * 60 * 1000
export const REAPER_INTERVAL_MS = 60 * 60 * 1000

const mapS3Unavailable = (error: { reason: string }) =>
  new StorageError({ reason: error.reason })

const toAttachment = (row: typeof attachmentIndex.$inferSelect) => ({
  id: row.id,
  url: attachmentUrl(row.orgSlug, row.id),
  filename: row.filename,
  contentType: row.contentType,
  byteSize: row.byteSize,
  status: row.status,
  uploadedBy: row.uploadedBy,
  createdAt: row.createdAt
})

const toAttachmentRow = (
  row: typeof attachmentIndex.$inferSelect,
  projectSlug: string | null,
  tickets: ReadonlyArray<AttachmentTicketRef>,
  holders: ReadonlySet<string>
) =>
  ({
    ...toAttachment(row),
    projectSlug,
    tickets,
    projectImage: holders.has(`project_image:${row.id}`),
    inDoc: holders.has(`doc:${row.id}`)
  }) satisfies AttachmentRow

const libraryAttachmentIsVisible = () =>
  or(publishedProject(projectIndex), isNull(projectIndex.slug))!

const make = Effect.gen(function* () {
  const db = yield* Db
  const access = yield* Access.Access
  const orgStorage = yield* OrgStorage.OrgStorage
  const s3 = yield* S3Storage.S3Storage

  const prepareIn = Effect.fn("Attachments.prepareIn")(function* (
    input: UploadInput,
    home: Readonly<{
      orgSlug: string
      projectSlug: string | null
      row: Pick<
        typeof attachmentIndex.$inferInsert,
        "organizationId" | "uploadedBy" | "projectId" | "spaceId"
      >
    }>
  ) {
    const { orgSlug, projectSlug, row } = home

    const invalid = validateUploadRequest(input)
    if (invalid) return yield* Effect.fail(uploadRejection(invalid))

    const connection = yield* orgStorage.requireConnection(orgSlug)

    const id = ulid()
    const objectKey = S3Storage.attachmentObjectKey({
      keyPrefix: connection.keyPrefix,
      orgSlug,
      projectSlug,
      attachmentId: id,
      filename: input.filename
    })

    const uploadUrl = yield* s3
      .presignPut(connection, objectKey, input.contentType, 900)
      .pipe(
        Effect.catchTag("S3Unavailable", (error) =>
          Effect.fail(mapS3Unavailable(error))
        )
      )

    yield* db
      .insert(attachmentIndex)
      .values({
        ...row,
        id,
        orgSlug,
        objectKey,
        filename: input.filename,
        contentType: input.contentType,
        byteSize: input.byteSize ?? 0,
        status: "pending"
      })
      .pipe(Effect.orDie)

    const now = yield* DateTime.now
    const expiresAt = DateTime.toDate(DateTime.addDuration(now, "900 seconds"))

    return {
      id,
      url: attachmentUrl(orgSlug, id),
      uploadUrl,
      expiresAt
    }
  })

  const prepare = Effect.fn("Attachments.prepare")(function* (
    input: UploadInput
  ) {
    const { orgSlug, slug, userId, organizationId, projectId } =
      yield* ProjectScope
    return yield* prepareIn(input, {
      orgSlug,
      projectSlug: slug,
      row: { organizationId, uploadedBy: userId, projectId }
    })
  })

  const prepareForDoc = Effect.fn("Attachments.prepareForDoc")(function* ({
    space,
    ...input
  }: PrepareDocAttachmentInput) {
    const scope = yield* OrgScope
    const spaceId = yield* ensureSpaceId(
      db,
      space === "personal" ? personalSpace(scope) : generalSpace(scope)
    )
    return yield* prepareIn(input, {
      orgSlug: scope.orgSlug,
      projectSlug: null,
      row: {
        organizationId: scope.organizationId,
        uploadedBy: scope.userId,
        spaceId
      }
    })
  })

  const commitWhere = Effect.fn("Attachments.commitWhere")(function* (
    orgSlug: string,
    attachmentId: string,
    allowed: SQL
  ) {
    const rows = yield* db
      .select()
      .from(attachmentIndex)
      .where(
        and(
          eq(attachmentIndex.id, attachmentId),
          eq(attachmentIndex.orgSlug, orgSlug),
          allowed
        )
      )
      .limit(1)
      .pipe(Effect.orDie)

    const row = rows[0]
    if (!row) return yield* new NotFound()

    if (row.status !== "pending") {
      return toAttachment(row)
    }

    const connection = yield* orgStorage.requireConnection(orgSlug)

    const head = yield* s3
      .headObject(connection, row.objectKey)
      .pipe(
        Effect.catchTag("S3Unavailable", (error) =>
          Effect.fail(mapS3Unavailable(error))
        )
      )

    if (!head) {
      return yield* new AttachmentNotUploaded()
    }

    const observedContentType = normalizeContentType(
      head.contentType ?? row.contentType
    )
    const invalid = validateUploadRequest({
      contentType: observedContentType,
      byteSize: head.byteSize
    })

    const sizeMismatch = head.byteSize !== row.byteSize

    if (invalid || sizeMismatch) {
      yield* s3
        .deleteObject(connection, row.objectKey)
        .pipe(
          Effect.catchTag("S3Unavailable", (error) =>
            Effect.fail(mapS3Unavailable(error))
          )
        )
      yield* db
        .delete(attachmentIndex)
        .where(eq(attachmentIndex.id, row.id))
        .pipe(Effect.orDie)

      return yield* Effect.fail(
        invalid === null
          ? new AttachmentTooLarge({
              maxBytes: attachmentMaxBytes(observedContentType)
            })
          : uploadRejection(invalid)
      )
    }

    const twin =
      head.contentHash === null
        ? undefined
        : (yield* db
            .select({ objectKey: attachmentIndex.objectKey })
            .from(attachmentIndex)
            .where(
              and(
                eq(attachmentIndex.orgSlug, orgSlug),
                eq(attachmentIndex.contentHash, head.contentHash),
                eq(attachmentIndex.byteSize, head.byteSize),
                inArray(attachmentIndex.status, ["live", "orphaned"])
              )
            )
            .limit(1)
            .pipe(Effect.orDie))[0]

    const canonicalPresent =
      twin === undefined
        ? false
        : yield* s3.headObject(connection, twin.objectKey).pipe(
            Effect.map((head) => head !== null),
            Effect.orElseSucceed(() => false)
          )

    const canonicalKey = canonicalPresent
      ? (twin?.objectKey ?? row.objectKey)
      : row.objectKey

    const now = yield* DateTime.nowAsDate
    const [updated] = yield* db
      .update(attachmentIndex)
      .set({
        status: sql`case when ${isReferenced} then 'live' else 'orphaned' end`,
        orphanedAt: sql`case when ${isReferenced} then null else ${now}::timestamptz end`,
        committedAt: now,
        contentType: observedContentType,
        byteSize: head.byteSize,
        contentHash: head.contentHash,
        objectKey: canonicalKey
      })
      .where(eq(attachmentIndex.id, row.id))
      .returning()
      .pipe(Effect.orDie)

    if (canonicalKey !== row.objectKey) {
      yield* s3
        .deleteObject(connection, row.objectKey)
        .pipe(
          Effect.catch((error) =>
            Effect.logError(
              "attachment dedupe left a duplicate object in the bucket",
              { attachmentId: row.id, objectKey: row.objectKey, error }
            )
          )
        )
    }

    return toAttachment(updated)
  })

  const commit = Effect.fn("Attachments.commit")(function* (
    attachmentId: string
  ) {
    const { orgSlug, projectId } = yield* ProjectScope
    return yield* commitWhere(
      orgSlug,
      attachmentId,
      eq(attachmentIndex.projectId, projectId)
    )
  })

  const commitForDoc = Effect.fn("Attachments.commitForDoc")(function* (
    attachmentId: string
  ) {
    const { orgSlug, userId } = yield* OrgScope
    return yield* commitWhere(
      orgSlug,
      attachmentId,
      eq(attachmentIndex.uploadedBy, userId)
    )
  })

  const storeBytes = Effect.fn("Attachments.storeBytes")(function* (
    file: Readonly<{ filename: string; contentType: string; bytes: Uint8Array }>
  ) {
    const prepared = yield* prepare({
      filename: file.filename,
      contentType: file.contentType,
      byteSize: file.bytes.byteLength
    })
    const [row] = yield* db
      .select({ objectKey: attachmentIndex.objectKey })
      .from(attachmentIndex)
      .where(eq(attachmentIndex.id, prepared.id))
      .limit(1)
      .pipe(Effect.orDie)
    if (!row) return yield* new NotFound()
    const { orgSlug } = yield* ProjectScope
    const connection = yield* orgStorage.requireConnection(orgSlug)
    yield* s3
      .putObject(connection, row.objectKey, file.contentType, file.bytes)
      .pipe(
        Effect.catchTag("S3Unavailable", (error) =>
          Effect.fail(mapS3Unavailable(error))
        )
      )
    return yield* commit(prepared.id)
  })

  const resolveForServing = Effect.fn("Attachments.resolveForServing")(
    function* (
      orgSlug: string,
      attachmentId: string,
      options?: { readonly download?: boolean }
    ) {
      const rows = yield* db
        .select({
          row: attachmentIndex,
          projectSlug: projectIndex.slug,
          spaceKind: docSpace.kind,
          spaceUserId: docSpace.userId
        })
        .from(attachmentIndex)
        .leftJoin(projectIndex, eq(projectIndex.id, attachmentIndex.projectId))
        .leftJoin(docSpace, eq(docSpace.id, attachmentIndex.spaceId))
        .where(
          and(
            eq(attachmentIndex.id, attachmentId),
            eq(attachmentIndex.orgSlug, orgSlug),
            libraryAttachmentIsVisible()
          )
        )
        .limit(1)
        .pipe(Effect.orDie)

      const found = rows[0]
      const row = found?.row
      if (!row || !isServableStatus(row.status)) {
        return yield* new NotFound()
      }

      const permitted =
        found.projectSlug !== null
          ? (yield* access.project(orgSlug, found.projectSlug)).permissions.can(
              { ticket: ["read"] }
            )
          : found.spaceKind !== null
            ? canReadOrgDocs(yield* access.org(orgSlug), {
                kind: found.spaceKind,
                userId: found.spaceUserId
              })
            : (yield* access.org(orgSlug)).permissions.can({
                storage: ["manage"]
              })
      if (!permitted) return yield* new Forbidden()

      const connection = yield* orgStorage.requireConnection(orgSlug)

      const url = yield* s3
        .presignGet(
          connection,
          row.objectKey,
          row.filename,
          attachmentOpensInline({
            contentType: row.contentType,
            download: options?.download ?? false
          }),
          attachmentSignedUrlSeconds(row.contentType)
        )
        .pipe(
          Effect.catchTag("S3Unavailable", (error) =>
            Effect.fail(mapS3Unavailable(error))
          )
        )

      return { url, contentType: row.contentType }
    }
  )

  const deleteObjectIfUnshared = (
    connection: S3Storage.S3Connection,
    row: { readonly id: string; readonly objectKey: string }
  ) =>
    Effect.gen(function* () {
      const sharers = yield* db
        .select({ id: attachmentIndex.id })
        .from(attachmentIndex)
        .where(eq(attachmentIndex.objectKey, row.objectKey))
        .limit(1)
        .pipe(Effect.orDie)

      if (sharers.length > 0) return
      yield* s3.deleteObject(connection, row.objectKey)
    })

  const listForOrg = Effect.fn("Attachments.listForOrg")(function* (
    params: AttachmentListParams
  ) {
    const { organizationId } = yield* OrgScope

    const limit = params.limit ?? DEFAULT_ATTACHMENT_LIMIT
    const plan = attachmentSortPlan(params.sort)
    const column =
      plan.column === "byteSize"
        ? attachmentIndex.byteSize
        : attachmentIndex.createdAt
    const order = plan.direction === "desc" ? desc : asc

    const conditions = [eq(attachmentIndex.organizationId, organizationId)]
    if (params.status) {
      conditions.push(eq(attachmentIndex.status, params.status))
    }
    if (params.projectSlug) {
      conditions.push(eq(projectIndex.slug, params.projectSlug))
    }
    const where = and(...conditions)

    const pageOf = Effect.gen(function* () {
      const items = yield* db
        .select({ row: attachmentIndex, projectSlug: projectIndex.slug })
        .from(attachmentIndex)
        .leftJoin(projectIndex, eq(projectIndex.id, attachmentIndex.projectId))
        .where(and(where, libraryAttachmentIsVisible()))
        .orderBy(order(column), order(attachmentIndex.id))
        .limit(limit)
        .offset(attachmentPageOffset(params.page, limit))
        .pipe(Effect.orDie)

      const references =
        items.length === 0
          ? []
          : yield* db
              .select({
                attachmentId: attachmentReference.attachmentId,
                projectSlug: projectIndex.slug,
                holderKind: attachmentReference.holderKind,
                holderId: attachmentReference.holderId
              })
              .from(attachmentReference)
              .leftJoin(
                projectIndex,
                eq(projectIndex.id, attachmentReference.projectId)
              )
              .where(
                and(
                  inArray(
                    attachmentReference.attachmentId,
                    items.map((item) => item.row.id)
                  ),
                  or(
                    publishedProject(projectIndex),
                    isNull(attachmentReference.projectId)
                  )
                )
              )
              .pipe(Effect.orDie)
      return { items, references }
    })

    const [{ items, references }, counted] = yield* Effect.all(
      [
        pageOf,
        db
          .select({ total: sql<number>`count(*)::int` })
          .from(attachmentIndex)
          .leftJoin(
            projectIndex,
            eq(projectIndex.id, attachmentIndex.projectId)
          )
          .where(and(where, libraryAttachmentIsVisible()))
          .pipe(Effect.orDie)
      ],
      { concurrency: 2 }
    )

    const byAttachment = new Map<string, Array<AttachmentTicketRef>>()
    const holders = new Set<string>()
    for (const reference of references) {
      holders.add(`${reference.holderKind}:${reference.attachmentId}`)
      if (reference.holderKind !== "ticket" || reference.projectSlug === null)
        continue
      const target = byAttachment.get(reference.attachmentId)
      const entry = {
        projectSlug: reference.projectSlug,
        ticketId: reference.holderId
      }
      if (target) target.push(entry)
      else byAttachment.set(reference.attachmentId, [entry])
    }

    return {
      items: items.map((item) =>
        toAttachmentRow(
          item.row,
          item.projectSlug,
          byAttachment.get(item.row.id) ?? [],
          holders
        )
      ),
      total: counted[0]?.total ?? 0
    }
  })

  const summarizeForOrg = Effect.fn("Attachments.summarizeForOrg")(
    function* () {
      const { organizationId } = yield* OrgScope

      const visible = db
        .select({
          status: attachmentIndex.status,
          byteSize: attachmentIndex.byteSize,
          charged: sql<boolean>`row_number() over (
            partition by ${attachmentIndex.objectKey}
            order by array_position(${sql.param([...STATUS_ORDER])}::text[], ${attachmentIndex.status})
          ) = 1`.as("charged")
        })
        .from(attachmentIndex)
        .leftJoin(projectIndex, eq(projectIndex.id, attachmentIndex.projectId))
        .where(
          and(
            eq(attachmentIndex.organizationId, organizationId),
            libraryAttachmentIsVisible()
          )
        )
        .as("visible")

      const totals = yield* db
        .select({
          status: visible.status,
          count: sql<number>`count(*)::int`,
          bytes:
            sql<number>`coalesce(sum(${visible.byteSize}) filter (where ${visible.charged}), 0)`.mapWith(
              Number
            )
        })
        .from(visible)
        .groupBy(visible.status)
        .pipe(Effect.orDie)

      return summarizeAttachments(totals)
    }
  )

  const deleteForOrg = Effect.fn("Attachments.deleteForOrg")(function* (
    attachmentId: string
  ) {
    const { organizationId, orgSlug } = yield* OrgScope

    const rows = yield* db
      .select({ attachment: attachmentIndex })
      .from(attachmentIndex)
      .leftJoin(projectIndex, eq(projectIndex.id, attachmentIndex.projectId))
      .where(
        and(
          eq(attachmentIndex.id, attachmentId),
          eq(attachmentIndex.organizationId, organizationId),
          libraryAttachmentIsVisible()
        )
      )
      .limit(1)
      .pipe(Effect.orDie)

    const row = rows[0]?.attachment
    if (!row) return yield* new NotFound()
    if (!isAttachmentDeletable(row)) return yield* new Forbidden()
    const projectImageRefs = yield* db
      .select({ attachmentId: attachmentReference.attachmentId })
      .from(attachmentReference)
      .where(
        and(
          eq(attachmentReference.attachmentId, row.id),
          eq(attachmentReference.holderKind, "project_image")
        )
      )
      .limit(1)
      .pipe(Effect.orDie)
    if (projectImageRefs.length > 0) return yield* new Forbidden()

    const connection = yield* orgStorage.requireConnection(orgSlug)

    const claimed = yield* db
      .delete(attachmentIndex)
      .where(
        and(
          eq(attachmentIndex.id, row.id),
          inArray(attachmentIndex.status, ["live", "orphaned"])
        )
      )
      .returning({ id: attachmentIndex.id })
      .pipe(Effect.orDie)

    if (claimed.length === 0) return yield* new Forbidden()

    return yield* deleteObjectIfUnshared(connection, row).pipe(
      Effect.catchTag("S3Unavailable", (error) =>
        Effect.fail(mapS3Unavailable(error))
      )
    )
  })

  const reconcile = Effect.fn("Attachments.reconcile")(function* (
    orgSlug: string,
    slug: string,
    holder: AttachmentHolder,
    markdown: string
  ) {
    return yield* projectInOrg(db, orgSlug, slug).pipe(
      Effect.flatMap((project) =>
        reconcileMarkdown(
          db,
          {
            orgSlug,
            organizationId: project.organizationId,
            projectId: project.id
          },
          holder,
          markdown
        )
      ),
      Effect.catchCause((cause) =>
        Effect.logError("attachment reconciliation failed", cause)
      )
    )
  })

  const projectAttachmentIds = (projectId: string) =>
    Effect.gen(function* () {
      const uploaded = yield* db
        .select({ id: attachmentIndex.id })
        .from(attachmentIndex)
        .where(eq(attachmentIndex.projectId, projectId))
        .pipe(Effect.orDie)
      const referenced = yield* db
        .select({ id: attachmentReference.attachmentId })
        .from(attachmentReference)
        .where(eq(attachmentReference.projectId, projectId))
        .pipe(Effect.orDie)
      return [...new Set([...uploaded, ...referenced].map((row) => row.id))]
    })

  const orphanProject = Effect.fn("Attachments.orphanProject")(function* <E, R>(
    orgSlug: string,
    slug: string,
    removal: Effect.Effect<void, E, R>
  ) {
    const ids = yield* db
      .transaction(() =>
        Effect.gen(function* () {
          const ids = yield* projectInOrg(db, orgSlug, slug).pipe(
            Effect.tap((project) =>
              db
                .select({ id: projectIndex.id })
                .from(projectIndex)
                .where(eq(projectIndex.id, project.id))
                .for("update")
                .pipe(Effect.orDie)
            ),
            Effect.flatMap((project) => projectAttachmentIds(project.id)),
            Effect.catchTag("NotFound", () => Effect.succeed([]))
          )
          yield* removal
          return ids
        })
      )
      .pipe(Effect.catchTag("SqlError", Effect.die))
    const orphaned = yield* refreshLiveness(db, ids).pipe(
      Effect.map((result) => result.orphaned),
      Effect.catchCause((cause) =>
        Effect.as(
          Effect.logError("orphaning project attachments failed", cause),
          0
        )
      )
    )
    return { orphaned }
  })

  const reapOnce = Effect.fn("Attachments.reapOnce")(function* () {
    const outsideHiddenProject = sql`not exists (select 1 from ${projectIndex} where ${projectIndex.id} = ${attachmentIndex.projectId} and ${projectIndex.publishedAt} is null)`
    return yield* Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const before = (ms: number) =>
        DateTime.toDate(DateTime.makeUnsafe(now - ms))
      const candidates = yield* db
        .select()
        .from(attachmentIndex)
        .where(
          and(
            or(
              and(
                eq(attachmentIndex.status, "pending"),
                lt(attachmentIndex.createdAt, before(PENDING_TTL_MS))
              ),
              and(
                eq(attachmentIndex.status, "orphaned"),
                lt(attachmentIndex.orphanedAt, before(ORPHAN_GRACE_MS))
              )
            ),
            outsideHiddenProject
          )
        )
        .pipe(Effect.orDie)

      const byOrg = new Map<string, Array<(typeof candidates)[number]>>()
      for (const row of candidates) {
        const existing = byOrg.get(row.orgSlug)
        if (existing) {
          existing.push(row)
        } else {
          byOrg.set(row.orgSlug, [row])
        }
      }

      let deleted = 0

      for (const [orgSlug, orgRows] of byOrg) {
        const connectionResult = yield* orgStorage
          .requireConnection(orgSlug)
          .pipe(Effect.result)

        if (Result.isFailure(connectionResult)) {
          yield* Effect.logError(
            "attachment reap failed to resolve org storage",
            { orgSlug, error: connectionResult.failure }
          )
          continue
        }

        const connection = connectionResult.success

        for (const row of orgRows) {
          const claimed = yield* db
            .delete(attachmentIndex)
            .where(
              and(
                eq(attachmentIndex.id, row.id),
                eq(attachmentIndex.status, row.status),
                outsideHiddenProject,
                or(
                  eq(attachmentIndex.status, "pending"),
                  sql`not ${isReferenced}`
                )
              )
            )
            .returning({ id: attachmentIndex.id })
            .pipe(Effect.orDie)

          if (claimed.length === 0) continue

          const outcome = yield* deleteObjectIfUnshared(connection, row).pipe(
            Effect.result
          )

          if (Result.isFailure(outcome)) {
            yield* Effect.logError(
              "attachment reap left an orphaned object in the bucket",
              {
                attachmentId: row.id,
                objectKey: row.objectKey,
                orgSlug,
                error: outcome.failure
              }
            )
            continue
          }

          deleted += 1
        }
      }

      return { deleted }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.andThen(
          Effect.logError("attachment reap failed", cause),
          Effect.succeed({ deleted: 0 })
        )
      )
    )
  })

  const missingIds = Effect.fn("Attachments.missingIds")(function* (
    orgSlug: string,
    ids: ReadonlyArray<string>
  ) {
    return yield* ids.length === 0
      ? Effect.succeed([])
      : db
          .select({ id: attachmentIndex.id })
          .from(attachmentIndex)
          .where(
            and(
              eq(attachmentIndex.orgSlug, orgSlug),
              inArray(attachmentIndex.id, [...ids]),
              inArray(attachmentIndex.status, ["live", "orphaned"])
            )
          )
          .pipe(
            Effect.map((rows) => {
              const resolvable = new Set(rows.map((row) => row.id))
              return ids.filter((id) => !resolvable.has(id))
            }),
            Effect.orDie
          )
  })

  const dedupeOnce = Effect.fn("Attachments.dedupeOnce")(function* () {
    return yield* Effect.gen(function* () {
      const unhashed = yield* db
        .select()
        .from(attachmentIndex)
        .where(
          and(
            isNull(attachmentIndex.contentHash),
            inArray(attachmentIndex.status, ["live", "orphaned"])
          )
        )
        .limit(DEDUPE_HASH_BATCH)
        .pipe(Effect.orDie)

      let hashed = 0

      for (const row of unhashed) {
        const connection = yield* orgStorage
          .requireConnection(row.orgSlug)
          .pipe(Effect.result)
        if (Result.isFailure(connection)) continue

        const head = yield* s3
          .headObject(connection.success, row.objectKey)
          .pipe(Effect.result)
        if (Result.isFailure(head) || head.success === null) continue
        if (head.success.contentHash === null) continue

        yield* db
          .update(attachmentIndex)
          .set({ contentHash: head.success.contentHash })
          .where(eq(attachmentIndex.id, row.id))
          .pipe(Effect.orDie)
        hashed += 1
      }

      const duplicated = yield* db
        .select({
          orgSlug: attachmentIndex.orgSlug,
          contentHash: attachmentIndex.contentHash,
          byteSize: attachmentIndex.byteSize
        })
        .from(attachmentIndex)
        .where(
          and(
            isNotNull(attachmentIndex.contentHash),
            inArray(attachmentIndex.status, ["live", "orphaned"])
          )
        )
        .groupBy(
          attachmentIndex.orgSlug,
          attachmentIndex.contentHash,
          attachmentIndex.byteSize
        )
        .having(sql`count(distinct ${attachmentIndex.objectKey}) > 1`)
        .pipe(Effect.orDie)

      if (duplicated.length === 0) return { hashed, deduped: 0 }

      const rows = yield* db
        .select({
          id: attachmentIndex.id,
          orgSlug: attachmentIndex.orgSlug,
          objectKey: attachmentIndex.objectKey,
          contentHash: attachmentIndex.contentHash,
          byteSize: attachmentIndex.byteSize,
          createdAt: attachmentIndex.createdAt
        })
        .from(attachmentIndex)
        .where(
          and(
            inArray(attachmentIndex.status, ["live", "orphaned"]),
            or(
              ...duplicated.map((group) =>
                and(
                  eq(attachmentIndex.orgSlug, group.orgSlug),
                  eq(attachmentIndex.contentHash, group.contentHash!),
                  eq(attachmentIndex.byteSize, group.byteSize)
                )
              )
            )
          )
        )
        .pipe(Effect.orDie)

      const byOrg = new Map<string, Array<(typeof rows)[number]>>()
      for (const row of rows) {
        const existing = byOrg.get(row.orgSlug)
        if (existing) existing.push(row)
        else byOrg.set(row.orgSlug, [row])
      }

      let deduped = 0

      for (const [orgSlug, orgRows] of byOrg) {
        const repoints = planDedupe({ rows: orgRows })
        if (repoints.length === 0) continue

        const connection = yield* orgStorage
          .requireConnection(orgSlug)
          .pipe(Effect.result)
        if (Result.isFailure(connection)) continue

        for (const repoint of repoints) {
          yield* db
            .update(attachmentIndex)
            .set({ objectKey: repoint.toKey })
            .where(eq(attachmentIndex.id, repoint.id))
            .pipe(Effect.orDie)

          const freed = yield* deleteObjectIfUnshared(connection.success, {
            id: repoint.id,
            objectKey: repoint.fromKey
          }).pipe(Effect.result)

          if (Result.isFailure(freed)) {
            yield* Effect.logError(
              "attachment dedupe left a duplicate object in the bucket",
              {
                attachmentId: repoint.id,
                objectKey: repoint.fromKey,
                orgSlug,
                error: freed.failure
              }
            )
            continue
          }
          deduped += 1
        }
      }

      return { hashed, deduped }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.andThen(
          Effect.logError("attachment dedupe failed", cause),
          Effect.succeed({ hashed: 0, deduped: 0 })
        )
      )
    )
  })

  return Attachments.of({
    prepare,
    prepareForDoc,
    commit,
    commitForDoc,
    storeBytes,
    resolveForServing,
    reconcile,
    orphanProject,
    listForOrg,
    summarizeForOrg,
    deleteForOrg,
    missingIds,
    reapOnce,
    dedupeOnce
  })
})

export const layer = Layer.effect(Attachments, make)
