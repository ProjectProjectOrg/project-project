import { Db } from "@pp/db"
import { publishedProject } from "@pp/db/projectVisibility"
import {
  figmaLinkIndex,
  figmaReference,
  organization,
  projectIndex
} from "@pp/db/schema"
import {
  AttachmentId,
  Slug,
  type FigmaLinkMetadata,
  NotFound,
  type StorageConfigMissing,
  StorageError,
  type StorageNotConnected,
  ProjectScope,
  type CurrentUser,
  Forbidden,
  extractFigmaRefs,
  figmaRefKey,
  type FigmaRef
} from "@pp/shared"
import { and, asc, eq, inArray, isNull } from "drizzle-orm"
import { Option, Schema } from "effect"
import * as Cause from "effect/Cause"
import * as Config from "effect/Config"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as FiberSet from "effect/FiberSet"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as Layer from "effect/Layer"
import * as Match from "effect/Match"
import { ulid } from "ulid"

import * as Access from "../access/Access"
import { projectInOrg } from "../projects/projectLookup"
import * as OrgStorage from "../storage/OrgStorage"
import * as S3Storage from "../storage/S3Storage"
import * as Figma from "./Figma"
import * as FigmaIntegrations from "./FigmaIntegrations"

export interface FigmaReferencePlan {
  readonly added: ReadonlyArray<string>
  readonly removed: ReadonlyArray<string>
}

export const planFigmaReferences = (input: {
  readonly existing: ReadonlySet<string>
  readonly referenced: ReadonlySet<string>
}) => ({
  added: [...input.referenced].filter((key) => !input.existing.has(key)),
  removed: [...input.existing].filter((key) => !input.referenced.has(key))
})

export const DEV_RESOURCE_NAME_MAX = 100

export const devResourceName = (ticketId: string, title: string) => {
  const prefix = `${ticketId} · `
  const room = DEV_RESOURCE_NAME_MAX - prefix.length
  return `${prefix}${title.slice(0, room)}`
}

export const shouldBacklink = (ref: { readonly nodeId: string | null }) =>
  ref.nodeId !== null

export const FIGMA_THUMBNAIL_URL_PREFIX = "/api/figma-thumbnails"

export const figmaThumbnailUrl = (orgSlug: string, linkId: string) =>
  `${FIGMA_THUMBNAIL_URL_PREFIX}/${orgSlug}/${linkId}`

export interface FigmaThumbnailRef {
  readonly orgSlug: Slug
  readonly linkId: AttachmentId
}

const FigmaThumbnailRefSchema = Schema.Struct({
  orgSlug: Slug,
  linkId: AttachmentId
})
const decodeFigmaThumbnailRef = Schema.decodeUnknownOption(
  FigmaThumbnailRefSchema
)

export const parseFigmaThumbnailUrl = (path: string) => {
  if (!path.startsWith(`${FIGMA_THUMBNAIL_URL_PREFIX}/`)) return null
  const rest = path.slice(FIGMA_THUMBNAIL_URL_PREFIX.length + 1)
  const parts = rest.split("/")
  if (parts.length !== 2) return null
  const [orgSlug, linkId] = parts
  return Option.getOrNull(decodeFigmaThumbnailRef({ orgSlug, linkId }))
}

export class FigmaLinks extends Context.Service<
  FigmaLinks,
  Readonly<{
    reconcileTicket: (
      orgSlug: string,
      slug: string,
      ticketId: string,
      title: string,
      body: string
    ) => Effect.Effect<void>
    listForTicket: (
      ticketId: string
    ) => Effect.Effect<ReadonlyArray<FigmaLinkMetadata>, never, ProjectScope>
    resolveThumbnailUrl: (
      orgSlug: string,
      linkId: string
    ) => Effect.Effect<
      string,
      | Forbidden
      | NotFound
      | StorageNotConnected
      | StorageConfigMissing
      | StorageError,
      CurrentUser
    >
  }>
>()("@pp/server-core/figma/FigmaLinks") {}

const THUMBNAIL_UPLOAD_TIMEOUT = "30 seconds"

class ThumbnailUploadFailed extends Data.TaggedError("ThumbnailUploadFailed")<{
  readonly reason: string
}> {}

const THUMBNAIL_SCALE = 2

const THUMBNAIL_UPLOAD_TTL_SECONDS = 300

const THUMBNAIL_VIEW_TTL_SECONDS = 3600

const RESOLVE_CONCURRENCY = 2

const METADATA_TTL_MS = 24 * 60 * 60 * 1000

const publicBaseUrl = Config.String("BETTER_AUTH_URL").pipe(
  Config.withDefault("http://localhost:5173")
)

const ticketUrl = (orgSlug: string, slug: string, ticketId: string) =>
  Effect.map(publicBaseUrl, (base) =>
    new URL(
      `/orgs/${orgSlug}/projects/${slug}/tickets/${ticketId}`,
      base
    ).toString()
  )

export const needsFigmaMetadata = (
  row: {
    readonly fetchedAt: Date | null
    readonly lastCheckStatus: "ok" | "error" | null
  },
  now: Date
) => {
  if (row.fetchedAt === null || row.lastCheckStatus !== "ok") return true
  return now.getTime() - row.fetchedAt.getTime() >= METADATA_TTL_MS
}

export const figmaThumbnailKey = (input: {
  readonly keyPrefix: string | null
  readonly orgSlug: string
  readonly projectSlug: string
  readonly fileKey: string
  readonly nodeId: string | null
}) => {
  const prefix = (input.keyPrefix ?? "").replace(/^\/+|\/+$/g, "")
  const node =
    input.nodeId === null
      ? "file"
      : input.nodeId.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
  const tail = `orgs/${input.orgSlug}/projects/${input.projectSlug}/figma/${input.fileKey}/${node === "" ? "file" : node}.png`
  return prefix === "" ? tail : `${prefix}/${tail}`
}

export const figmaCheckReason = (error: Figma.FigmaCallError) =>
  Match.value(error).pipe(
    Match.tagsExhaustive({
      FigmaAuthInvalid: () => "figma_auth_invalid",
      FigmaRateLimited: () => "figma_rate_limited",
      FigmaFileNotFound: () => "figma_file_not_found",
      FigmaError: () => "figma_unavailable"
    })
  )

export const figmaLinkMetadata = (input: {
  readonly fileKey: string
  readonly nodeId: string | null
  readonly name: string | null
  readonly fileName: string | null
  readonly lastModified: Date | null
  readonly thumbnailUrl: string | null
}) => ({
  fileKey: input.fileKey,
  nodeId: input.nodeId,
  name: input.name ?? input.fileName ?? input.fileKey,
  fileName: input.fileName ?? input.fileKey,
  thumbnailUrl: input.thumbnailUrl,
  lastModified:
    input.lastModified === null
      ? null
      : DateTime.fromDateUnsafe(input.lastModified)
})

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient
  const access = yield* Access.Access
  const db = yield* Db
  const figma = yield* Figma.Figma
  const integrations = yield* FigmaIntegrations.FigmaIntegrations
  const orgStorage = yield* OrgStorage.OrgStorage
  const s3 = yield* S3Storage.S3Storage
  const followUps = yield* FiberSet.make()

  const uploadThumbnail = (
    connection: S3Storage.S3Connection,
    key: string,
    bytes: Uint8Array
  ) =>
    Effect.gen(function* () {
      const url = yield* s3.presignPut(
        connection,
        key,
        "image/png",
        THUMBNAIL_UPLOAD_TTL_SECONDS
      )
      const response = yield* http
        .execute(
          HttpClientRequest.put(url).pipe(
            HttpClientRequest.bodyUint8Array(bytes, "image/png")
          )
        )
        .pipe(
          Effect.timeout(THUMBNAIL_UPLOAD_TIMEOUT),
          Effect.mapError(
            () =>
              new ThumbnailUploadFailed({ reason: "thumbnail_upload_failed" })
          )
        )
      if (!Figma.isOk(response)) {
        return yield* new ThumbnailUploadFailed({
          reason: "thumbnail_upload_rejected"
        })
      }
      return key
    })

  const resolveThumbnail = (
    credential: Figma.FigmaCredential,
    orgSlug: string,
    projectSlug: string,
    ref: FigmaRef
  ) =>
    Effect.gen(function* () {
      const connection = yield* orgStorage.requireConnection(orgSlug)
      const bytes = yield* figma.renderNode(
        credential,
        ref.fileKey,
        ref.nodeId,
        THUMBNAIL_SCALE
      )
      const key = figmaThumbnailKey({
        keyPrefix: connection.keyPrefix,
        orgSlug,
        projectSlug,
        fileKey: ref.fileKey,
        nodeId: ref.nodeId
      })
      return yield* uploadThumbnail(connection, key, bytes)
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logDebug("figma thumbnail skipped").pipe(
          Effect.annotateLogs({
            orgSlug,
            fileKey: ref.fileKey,
            cause: Cause.pretty(cause)
          }),
          Effect.as(null)
        )
      )
    )

  const recordError = (linkId: string, reason: string) =>
    Effect.gen(function* () {
      const now = yield* DateTime.nowAsDate
      yield* db
        .update(figmaLinkIndex)
        .set({
          lastCheckStatus: "error",
          lastCheckError: reason,
          fetchedAt: now
        })
        .where(eq(figmaLinkIndex.id, linkId))
    })

  const resolveOne = (
    orgSlug: string,
    slug: string,
    entry: { readonly linkId: string; readonly ref: FigmaRef }
  ) =>
    Effect.gen(function* () {
      const credential = yield* integrations.credentialFor(orgSlug, slug, null)
      const file = yield* figma.getFile(credential, entry.ref.fileKey)
      const nodeName =
        entry.ref.nodeId === null
          ? null
          : yield* figma
              .getNodeName(credential, entry.ref.fileKey, entry.ref.nodeId)
              .pipe(Effect.map((node) => node.name))
      const thumbnailKey = yield* resolveThumbnail(
        credential,
        orgSlug,
        slug,
        entry.ref
      )
      const now = yield* DateTime.nowAsDate
      yield* db
        .update(figmaLinkIndex)
        .set({
          name: nodeName,
          fileName: file.name,
          lastModified: file.lastModified,
          fetchedAt: now,
          lastCheckStatus: "ok",
          lastCheckError: null,
          ...(thumbnailKey === null ? {} : { thumbnailKey })
        })
        .where(eq(figmaLinkIndex.id, entry.linkId))
    }).pipe(
      Effect.catchTag("FigmaNotConnected", () =>
        Effect.logDebug("figma metadata skipped: project not connected").pipe(
          Effect.annotateLogs({ orgSlug, projectSlug: slug }),
          Effect.andThen(recordError(entry.linkId, "figma_not_connected"))
        )
      ),
      Effect.catchTags({
        FigmaAuthInvalid: (error) =>
          Effect.all(
            [
              recordError(entry.linkId, figmaCheckReason(error)),
              integrations.markProjectCredentialRejected(
                orgSlug,
                slug,
                figmaCheckReason(error)
              )
            ],
            { discard: true }
          ),
        FigmaRateLimited: (error) =>
          recordError(entry.linkId, figmaCheckReason(error)),
        FigmaFileNotFound: (error) =>
          recordError(entry.linkId, figmaCheckReason(error)),
        FigmaError: (error) =>
          recordError(entry.linkId, figmaCheckReason(error))
      }),
      Effect.catchCause((cause) =>
        Effect.logWarning("figma metadata resolution failed").pipe(
          Effect.annotateLogs({
            orgSlug,
            projectSlug: slug,
            fileKey: entry.ref.fileKey,
            cause: Cause.pretty(cause)
          })
        )
      )
    )

  const resolveLinks = (
    orgSlug: string,
    slug: string,
    entries: ReadonlyArray<{
      readonly linkId: string
      readonly ref: FigmaRef
    }>
  ) =>
    Effect.forEach(entries, (entry) => resolveOne(orgSlug, slug, entry), {
      concurrency: RESOLVE_CONCURRENCY,
      discard: true
    })

  const createBacklinks = (
    orgSlug: string,
    slug: string,
    projectId: string,
    ticketId: string,
    title: string,
    entries: ReadonlyArray<{
      readonly linkId: string
      readonly ref: FigmaRef
    }>
  ) =>
    Effect.gen(function* () {
      if (entries.length === 0) return

      const credential = yield* integrations.credentialFor(orgSlug, slug, null)
      const url = yield* ticketUrl(orgSlug, slug, ticketId)
      const name = devResourceName(ticketId, title)

      yield* Effect.forEach(
        entries,
        (entry) =>
          Effect.gen(function* () {
            if (entry.ref.nodeId === null) return
            const devResourceId = yield* figma.createDevResource(credential, {
              fileKey: entry.ref.fileKey,
              nodeId: entry.ref.nodeId,
              name,
              url
            })
            if (devResourceId === null) return
            const updated = yield* db
              .update(figmaReference)
              .set({ devResourceId })
              .where(
                and(
                  eq(figmaReference.linkId, entry.linkId),
                  eq(figmaReference.projectId, projectId),
                  eq(figmaReference.ticketId, ticketId),
                  isNull(figmaReference.devResourceId)
                )
              )
              .returning({ linkId: figmaReference.linkId })
            if (updated.length === 0) {
              yield* figma.deleteDevResource(
                credential,
                entry.ref.fileKey,
                devResourceId
              )
            }
          }),
        { concurrency: RESOLVE_CONCURRENCY, discard: true }
      )
    }).pipe(
      Effect.catchTag("FigmaNotConnected", () =>
        Effect.logDebug("figma backlink skipped: project not connected").pipe(
          Effect.annotateLogs({ orgSlug, projectSlug: slug, ticketId })
        )
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("figma backlink failed").pipe(
          Effect.annotateLogs({
            orgSlug,
            projectSlug: slug,
            ticketId,
            cause: Cause.pretty(cause)
          })
        )
      )
    )

  const retractBacklinks = (
    orgSlug: string,
    slug: string,
    projectId: string,
    ticketId: string,
    entries: ReadonlyArray<{
      readonly linkId: string
      readonly fileKey: string
      readonly devResourceId: string
    }>
  ) =>
    Effect.gen(function* () {
      if (entries.length === 0) return
      const credential = yield* integrations.credentialFor(orgSlug, slug, null)
      yield* Effect.forEach(
        entries,
        (entry) =>
          Effect.gen(function* () {
            yield* figma.deleteDevResource(
              credential,
              entry.fileKey,
              entry.devResourceId
            )
            yield* db
              .delete(figmaReference)
              .where(
                and(
                  eq(figmaReference.linkId, entry.linkId),
                  eq(figmaReference.projectId, projectId),
                  eq(figmaReference.ticketId, ticketId)
                )
              )
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning(
                "figma backlink retraction failed; reference retained for retry"
              ).pipe(
                Effect.annotateLogs({
                  orgSlug,
                  projectSlug: slug,
                  ticketId,
                  fileKey: entry.fileKey,
                  cause: Cause.pretty(cause)
                })
              )
            )
          ),
        { concurrency: RESOLVE_CONCURRENCY, discard: true }
      )
    }).pipe(
      Effect.catchTag("FigmaNotConnected", () =>
        Effect.logDebug(
          "figma backlink retraction skipped: project not connected"
        ).pipe(Effect.annotateLogs({ orgSlug, projectSlug: slug, ticketId }))
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("figma backlink retraction failed").pipe(
          Effect.annotateLogs({
            orgSlug,
            projectSlug: slug,
            ticketId,
            cause: Cause.pretty(cause)
          })
        )
      )
    )

  const upsertLink = (
    organizationId: string,
    projectId: string,
    ref: FigmaRef
  ) =>
    Effect.gen(function* () {
      const found = yield* db
        .select({
          id: figmaLinkIndex.id,
          fetchedAt: figmaLinkIndex.fetchedAt,
          lastCheckStatus: figmaLinkIndex.lastCheckStatus
        })
        .from(figmaLinkIndex)
        .where(
          and(
            eq(figmaLinkIndex.projectId, projectId),
            eq(figmaLinkIndex.fileKey, ref.fileKey),
            ref.nodeId === null
              ? isNull(figmaLinkIndex.nodeId)
              : eq(figmaLinkIndex.nodeId, ref.nodeId)
          )
        )
        .limit(1)
      const existing = found[0]
      if (existing !== undefined) {
        const now = yield* DateTime.nowAsDate
        return {
          id: existing.id,
          resolve: needsFigmaMetadata(existing, now)
        }
      }

      const inserted = yield* db
        .insert(figmaLinkIndex)
        .values({
          id: ulid(),
          organizationId,
          projectId,
          fileKey: ref.fileKey,
          nodeId: ref.nodeId,
          kind: ref.kind
        })
        .onConflictDoUpdate({
          target: [
            figmaLinkIndex.projectId,
            figmaLinkIndex.fileKey,
            figmaLinkIndex.nodeId
          ],
          set: { kind: ref.kind }
        })
        .returning({ id: figmaLinkIndex.id })
      const id = inserted[0]?.id
      return id === undefined ? null : { id, resolve: true }
    })

  const reconcile = (
    orgSlug: string,
    slug: string,
    ticketId: string,
    title: string,
    body: string
  ) =>
    Effect.gen(function* () {
      const project = yield* projectInOrg(db, orgSlug, slug)
      const refs = extractFigmaRefs(body)
      const byKey = new Map(refs.map((ref) => [figmaRefKey(ref), ref]))

      const existingRows = yield* db
        .select({
          linkId: figmaReference.linkId,
          fileKey: figmaLinkIndex.fileKey,
          nodeId: figmaLinkIndex.nodeId,
          fetchedAt: figmaLinkIndex.fetchedAt,
          lastCheckStatus: figmaLinkIndex.lastCheckStatus,
          devResourceId: figmaReference.devResourceId
        })
        .from(figmaReference)
        .innerJoin(figmaLinkIndex, eq(figmaReference.linkId, figmaLinkIndex.id))
        .where(
          and(
            eq(figmaReference.projectId, project.id),
            eq(figmaReference.ticketId, ticketId)
          )
        )

      const existingByKey = new Map(
        existingRows.map((row) => [`${row.fileKey}/${row.nodeId ?? ""}`, row])
      )

      const plan = planFigmaReferences({
        existing: new Set(existingByKey.keys()),
        referenced: new Set(byKey.keys())
      })

      const removalsToRetract: Array<{
        readonly linkId: string
        readonly fileKey: string
        readonly devResourceId: string
      }> = []
      const removalsToDeleteNow: Array<string> = []
      for (const key of plan.removed) {
        const row = existingByKey.get(key)
        if (row === undefined) continue
        if (row.devResourceId !== null) {
          removalsToRetract.push({
            linkId: row.linkId,
            fileKey: row.fileKey,
            devResourceId: row.devResourceId
          })
        } else {
          removalsToDeleteNow.push(row.linkId)
        }
      }
      if (removalsToDeleteNow.length > 0) {
        yield* db
          .delete(figmaReference)
          .where(
            and(
              eq(figmaReference.projectId, project.id),
              eq(figmaReference.ticketId, ticketId),
              inArray(figmaReference.linkId, removalsToDeleteNow)
            )
          )
      }

      const now = yield* DateTime.nowAsDate
      const toResolve: Array<{
        readonly linkId: string
        readonly ref: FigmaRef
      }> = []
      const toBacklink: Array<{
        readonly linkId: string
        readonly ref: FigmaRef
      }> = []
      for (const [key, ref] of byKey) {
        const row = existingByKey.get(key)
        if (row === undefined) continue
        if (needsFigmaMetadata(row, now)) {
          toResolve.push({ linkId: row.linkId, ref })
        }
        if (shouldBacklink(ref) && row.devResourceId === null) {
          toBacklink.push({ linkId: row.linkId, ref })
        }
      }

      if (plan.added.length > 0) {
        const added: Array<{
          readonly linkId: string
          readonly ref: FigmaRef
        }> = []
        const upserted = yield* Effect.forEach(
          plan.added.flatMap((key) => {
            const ref = byKey.get(key)
            return ref === undefined ? [] : [ref]
          }),
          (ref) =>
            upsertLink(project.organizationId, project.id, ref).pipe(
              Effect.map((link) => ({ ref, link }))
            ),
          { concurrency: 8 }
        )
        for (const { ref, link } of upserted) {
          if (link === null) continue
          added.push({ linkId: link.id, ref })
          if (link.resolve) toResolve.push({ linkId: link.id, ref })
          if (shouldBacklink(ref)) toBacklink.push({ linkId: link.id, ref })
        }

        if (added.length > 0) {
          yield* db
            .insert(figmaReference)
            .values(
              added.map((entry) => ({
                linkId: entry.linkId,
                projectId: project.id,
                ticketId
              }))
            )
            .onConflictDoNothing()
        }
      }

      if (
        toResolve.length === 0 &&
        toBacklink.length === 0 &&
        removalsToRetract.length === 0
      ) {
        return
      }

      yield* FiberSet.run(
        followUps,
        Effect.gen(function* () {
          if (toResolve.length > 0) {
            yield* resolveLinks(orgSlug, slug, toResolve)
          }
          if (toBacklink.length > 0) {
            yield* createBacklinks(
              orgSlug,
              slug,
              project.id,
              ticketId,
              title,
              toBacklink
            )
          }
          if (removalsToRetract.length > 0) {
            yield* retractBacklinks(
              orgSlug,
              slug,
              project.id,
              ticketId,
              removalsToRetract
            )
          }
        })
      )
    })

  const reconcileTicket = Effect.fn("FigmaLinks.reconcileTicket")(function* (
    orgSlug: string,
    slug: string,
    ticketId: string,
    title: string,
    body: string
  ) {
    return yield* reconcile(orgSlug, slug, ticketId, title, body).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("figma reconciliation skipped").pipe(
          Effect.annotateLogs({
            orgSlug,
            projectSlug: slug,
            ticketId,
            cause: Cause.pretty(cause)
          })
        )
      ),
      Effect.asVoid
    )
  })

  const listForTicket = Effect.fn("FigmaLinks.listForTicket")(function* (
    ticketId: string
  ) {
    const { orgSlug, projectId } = yield* ProjectScope

    const rows = yield* db
      .select({
        linkId: figmaLinkIndex.id,
        fileKey: figmaLinkIndex.fileKey,
        nodeId: figmaLinkIndex.nodeId,
        name: figmaLinkIndex.name,
        fileName: figmaLinkIndex.fileName,
        thumbnailKey: figmaLinkIndex.thumbnailKey,
        lastModified: figmaLinkIndex.lastModified
      })
      .from(figmaReference)
      .innerJoin(figmaLinkIndex, eq(figmaReference.linkId, figmaLinkIndex.id))
      .where(
        and(
          eq(figmaReference.projectId, projectId),
          eq(figmaReference.ticketId, ticketId)
        )
      )
      .orderBy(asc(figmaReference.createdAt))
      .pipe(Effect.orDie)

    return rows.map((row) =>
      figmaLinkMetadata({
        ...row,
        thumbnailUrl:
          row.thumbnailKey === null
            ? null
            : figmaThumbnailUrl(orgSlug, row.linkId)
      })
    )
  })

  const resolveThumbnailUrl = Effect.fn("FigmaLinks.resolveThumbnailUrl")(
    function* (orgSlug: string, linkId: string) {
      const rows = yield* db
        .select({
          thumbnailKey: figmaLinkIndex.thumbnailKey,
          projectSlug: projectIndex.slug
        })
        .from(figmaLinkIndex)
        .innerJoin(figmaReference, eq(figmaReference.linkId, figmaLinkIndex.id))
        .innerJoin(projectIndex, eq(projectIndex.id, figmaReference.projectId))
        .innerJoin(
          organization,
          eq(organization.id, figmaLinkIndex.organizationId)
        )
        .where(
          and(
            eq(figmaLinkIndex.id, linkId),
            eq(organization.slug, orgSlug),
            publishedProject(projectIndex)
          )
        )
        .pipe(Effect.orDie)

      if (rows.length === 0) {
        return yield* new NotFound()
      }

      yield* Effect.firstSuccessOf(
        rows.map((row) =>
          access
            .project(orgSlug, row.projectSlug)
            .pipe(
              Effect.flatMap((scope) =>
                scope.permissions.can({ figma: ["read"] })
                  ? Effect.void
                  : Effect.fail(new Forbidden())
              )
            )
        )
      )

      const thumbnailKey = rows[0].thumbnailKey
      if (thumbnailKey === null) {
        return yield* new NotFound()
      }

      const connection = yield* orgStorage.requireConnection(orgSlug)

      return yield* s3
        .presignGet(
          connection,
          thumbnailKey,
          "thumbnail.png",
          true,
          THUMBNAIL_VIEW_TTL_SECONDS
        )
        .pipe(
          Effect.catchTag("S3Unavailable", (error) =>
            Effect.fail(new StorageError({ reason: error.reason }))
          )
        )
    }
  )

  return FigmaLinks.of({
    reconcileTicket,
    listForTicket,
    resolveThumbnailUrl
  })
})

export const layer = Layer.effect(FigmaLinks, make)
