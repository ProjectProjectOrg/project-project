import { Db } from "@pp/db"
import { projectStatus } from "@pp/db/schema"
import {
  type ActivityActor,
  type CreateStatusInput,
  type DeleteStatusInput,
  Forbidden,
  NotFound,
  OrderKey,
  ProjectStatus,
  StatusColor,
  StatusLabel,
  StatusSlug,
  deriveStatusSlug,
  isReservedStatusSlug,
  lastKeyInPhase,
  pickStatusColor,
  ProjectScope,
  type ReorderStatusInput,
  type UpdateStatusInput,
  StatusChangeRejected
} from "@pp/shared"
import { and, eq, sql } from "drizzle-orm"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { generateKeyBetween } from "fractional-indexing"

import * as MetadataCache from "../cache/MetadataCache"
import type * as Markdown from "../markdown/Markdown"
import * as TicketIndex from "../tickets/TicketIndex"
import * as TicketRewrites from "../tickets/TicketRewrites"

export class ProjectStatuses extends Context.Service<
  ProjectStatuses,
  Readonly<{
    list: () => Effect.Effect<ReadonlyArray<ProjectStatus>, never, ProjectScope>
    create: (
      input: CreateStatusInput
    ) => Effect.Effect<ProjectStatus, StatusChangeRejected, ProjectScope>
    update: (
      statusSlug: string,
      input: UpdateStatusInput
    ) => Effect.Effect<
      ProjectStatus,
      Forbidden | NotFound | StatusChangeRejected | Markdown.MarkdownError,
      ProjectScope | ActivityActor
    >
    reorder: (
      statusSlug: string,
      input: ReorderStatusInput
    ) => Effect.Effect<
      ProjectStatus,
      NotFound | StatusChangeRejected,
      ProjectScope
    >
    remove: (
      statusSlug: string,
      input: DeleteStatusInput
    ) => Effect.Effect<
      void,
      Forbidden | NotFound | StatusChangeRejected | Markdown.MarkdownError,
      ProjectScope | ActivityActor
    >
  }>
>()("@pp/server-core/projects/ProjectStatuses") {}

const makeSlug = Schema.decodeUnknownSync(StatusSlug)
const makeLabel = Schema.decodeUnknownSync(StatusLabel)
const makeColor = Schema.decodeUnknownSync(StatusColor)

const rowToStatus = (r: typeof projectStatus.$inferSelect) =>
  ({
    slug: makeSlug(r.slug),
    label: makeLabel(r.label),
    icon: r.icon,
    color: makeColor(r.color),
    phase: r.phase,
    orderKey: OrderKey.make(r.orderKey),
    description: r.description,
    createdBy: r.createdBy,
    createdAt: r.createdAt
  }) satisfies ProjectStatus

const make = Effect.gen(function* () {
  const db = yield* Db
  const cache = Option.getOrUndefined(
    yield* Effect.serviceOption(MetadataCache.MetadataCache)
  )
  const invalidateStatuses = cache ? cache.invalidate("statuses") : Effect.void
  const ticketIndex = yield* TicketIndex.TicketIndex
  const rewrites = yield* TicketRewrites.TicketRewrites

  const list = Effect.fn("ProjectStatuses.list")(function* () {
    const { projectId } = yield* ProjectScope
    const rows = yield* db.query.projectStatus
      .findMany({
        where: {
          RAW: (table, _operators) => _operators.eq(table.projectId, projectId)
        },
        orderBy: (table, operators) => [
          operators.asc(table.phase),
          operators.asc(sql`${table.orderKey} collate "C"`)
        ]
      })
      .pipe(Effect.orDie)
    return rows.map(rowToStatus)
  })

  const DEFAULT_ICON = "Circle"

  const create = Effect.fn("ProjectStatuses.create")(function* (
    input: CreateStatusInput
  ) {
    const { userId, projectId } = yield* ProjectScope

    const derived = deriveStatusSlug(input.label)
    if (derived.length === 0)
      return yield* new StatusChangeRejected({ kind: "invalid_label" })
    if (isReservedStatusSlug(derived))
      return yield* new StatusChangeRejected({ kind: "reserved_slug" })

    const existing = yield* db.query.projectStatus
      .findMany({
        where: {
          RAW: (table, _operators) => _operators.eq(table.projectId, projectId)
        }
      })
      .pipe(Effect.orDie)

    if (existing.some((s) => s.slug === derived))
      return yield* new StatusChangeRejected({ kind: "slug_exists" })

    const phase = input.phase ?? "started"
    const nextKey = generateKeyBetween(lastKeyInPhase(existing, phase), null)

    const color = input.color ?? pickStatusColor(existing.map((s) => s.color))
    const icon = input.icon ?? DEFAULT_ICON

    const inserted = yield* db
      .insert(projectStatus)
      .values({
        projectId,
        slug: derived,
        label: input.label,
        icon,
        color,
        description: input.description ?? null,
        phase,
        orderKey: nextKey,
        createdBy: userId
      })
      .returning()
      .pipe(Effect.orDie)
    yield* invalidateStatuses
    return rowToStatus(inserted[0])
  })

  const update = Effect.fn("ProjectStatuses.update")(function* (
    statusSlug: string,
    input: UpdateStatusInput
  ) {
    const { orgSlug, slug, projectId } = yield* ProjectScope

    const current = yield* db.query.projectStatus
      .findFirst({
        where: {
          RAW: (table, _operators) =>
            _operators.and(
              _operators.eq(table.projectId, projectId),
              _operators.eq(table.slug, statusSlug)
            )!
        }
      })
      .pipe(Effect.orDie)
    if (!current) return yield* new NotFound()

    const touchesIdentity =
      input.label !== undefined || input.icon !== undefined
    if (isReservedStatusSlug(statusSlug) && touchesIdentity)
      return yield* new Forbidden()

    const description =
      input.description === undefined ? current.description : input.description

    const newLabel = input.label ?? current.label
    const newSlug = input.label ? deriveStatusSlug(input.label) : current.slug

    if (newSlug.length === 0)
      return yield* new StatusChangeRejected({ kind: "invalid_label" })

    if (newSlug !== current.slug) {
      if (isReservedStatusSlug(newSlug))
        return yield* new StatusChangeRejected({ kind: "reserved_slug" })
      const collision = yield* db.query.projectStatus
        .findFirst({
          where: {
            RAW: (table, _operators) =>
              _operators.and(
                _operators.eq(table.projectId, projectId),
                _operators.eq(table.slug, newSlug)
              )!
          }
        })
        .pipe(Effect.orDie)
      if (collision)
        return yield* new StatusChangeRejected({ kind: "slug_exists" })
    }

    const cosmetic = newSlug === current.slug

    if (cosmetic) {
      const updated = yield* db
        .update(projectStatus)
        .set({
          label: newLabel,
          icon: input.icon ?? current.icon,
          color: input.color ?? current.color,
          description
        })
        .where(
          and(
            eq(projectStatus.projectId, projectId),
            eq(projectStatus.slug, statusSlug)
          )
        )
        .returning()
        .pipe(Effect.orDie)
      yield* invalidateStatuses
      return rowToStatus(updated[0])
    }

    const indexProject = yield* ticketIndex.projectFor(orgSlug, slug)
    const affectedIds = yield* ticketIndex.findTicketIdsByStatus(
      indexProject,
      current.slug
    )
    yield* rewrites.moveToStatus(orgSlug, slug, affectedIds, newSlug, "renamed")
    const updated = yield* db
      .update(projectStatus)
      .set({
        slug: newSlug,
        label: newLabel,
        icon: input.icon ?? current.icon,
        color: input.color ?? current.color,
        description
      })
      .where(
        and(
          eq(projectStatus.projectId, projectId),
          eq(projectStatus.slug, statusSlug)
        )
      )
      .returning()
      .pipe(Effect.orDie)
    yield* invalidateStatuses
    return rowToStatus(updated[0])
  })

  const reorder = Effect.fn("ProjectStatuses.reorder")(function* (
    statusSlug: string,
    input: ReorderStatusInput
  ) {
    const { projectId } = yield* ProjectScope
    const current = yield* db.query.projectStatus
      .findFirst({
        where: {
          RAW: (table, _operators) =>
            _operators.and(
              _operators.eq(table.projectId, projectId),
              _operators.eq(table.slug, statusSlug)
            )!
        }
      })
      .pipe(Effect.orDie)
    if (!current) return yield* new NotFound()
    if (isReservedStatusSlug(statusSlug) && input.phase !== current.phase)
      return yield* new StatusChangeRejected({ kind: "builtin_phase" })
    const updated = yield* db
      .update(projectStatus)
      .set({ phase: input.phase, orderKey: input.orderKey })
      .where(
        and(
          eq(projectStatus.projectId, projectId),
          eq(projectStatus.slug, statusSlug)
        )
      )
      .returning()
      .pipe(Effect.orDie)
    if (updated.length === 0) return yield* new NotFound()
    yield* invalidateStatuses
    return rowToStatus(updated[0])
  })

  const remove = Effect.fn("ProjectStatuses.remove")(function* (
    statusSlug: string,
    input: DeleteStatusInput
  ) {
    const { orgSlug, slug, projectId } = yield* ProjectScope
    if (isReservedStatusSlug(statusSlug)) return yield* new Forbidden()

    const current = yield* db.query.projectStatus
      .findFirst({
        where: {
          RAW: (table, _operators) =>
            _operators.and(
              _operators.eq(table.projectId, projectId),
              _operators.eq(table.slug, statusSlug)
            )!
        }
      })
      .pipe(Effect.orDie)
    if (!current) return yield* new NotFound()

    const indexProject = yield* ticketIndex.projectFor(orgSlug, slug)
    const affectedIds = yield* ticketIndex.findTicketIdsByStatus(
      indexProject,
      statusSlug
    )
    if (affectedIds.length > 0) {
      if (!input.reassignTo)
        return yield* new StatusChangeRejected({ kind: "reassign_required" })
      if (input.reassignTo === statusSlug)
        return yield* new StatusChangeRejected({
          kind: "reassign_target_invalid"
        })
      const reassignTo = input.reassignTo
      const target = yield* db.query.projectStatus
        .findFirst({
          where: {
            RAW: (table, _operators) =>
              _operators.and(
                _operators.eq(table.projectId, projectId),
                _operators.eq(table.slug, reassignTo)
              )!
          }
        })
        .pipe(Effect.orDie)
      if (!target)
        return yield* new StatusChangeRejected({
          kind: "reassign_target_missing"
        })

      yield* rewrites.moveToStatus(
        orgSlug,
        slug,
        affectedIds,
        input.reassignTo,
        "removed"
      )
    }
    yield* db
      .delete(projectStatus)
      .where(
        and(
          eq(projectStatus.projectId, projectId),
          eq(projectStatus.slug, statusSlug)
        )
      )
      .pipe(Effect.orDie)
    yield* invalidateStatuses
  })

  return ProjectStatuses.of({ list, create, update, reorder, remove })
})

export const layer = Layer.effect(ProjectStatuses, make)
