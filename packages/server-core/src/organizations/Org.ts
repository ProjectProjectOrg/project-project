import { Db } from "@pp/db"
import { member, organization } from "@pp/db/schema"
import {
  ORG_DELETE_GRACE_DAYS,
  type Org as OrgSummary,
  type OrgDetail,
  OrgRole,
  OrgScope,
  OrgRestoreRejected
} from "@pp/shared"
import { and, eq, isNull } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import * as MetadataCache from "../cache/MetadataCache"

export class Org extends Context.Service<
  Org,
  Readonly<{
    myOrgs: (userId: string) => Effect.Effect<ReadonlyArray<OrgSummary>>
    get: () => Effect.Effect<OrgDetail, never, OrgScope>
    softDelete: () => Effect.Effect<OrgDetail, never, OrgScope>
    restore: () => Effect.Effect<OrgDetail, OrgRestoreRejected, OrgScope>
  }>
>()("@pp/server-core/organizations/Org") {}

const makeRole = Schema.decodeUnknownSync(OrgRole)

const purgeAtFor = (deletedAt: Date) =>
  DateTime.toDate(
    DateTime.add(DateTime.fromDateUnsafe(deletedAt), {
      days: ORG_DELETE_GRACE_DAYS
    })
  )

const make = Effect.gen(function* () {
  const db = yield* Db
  const cache = Option.getOrUndefined(
    yield* Effect.serviceOption(MetadataCache.MetadataCache)
  )
  const invalidateAccess = cache ? cache.invalidate("access") : Effect.void

  const detail = (scope: OrgScope["Service"], deletedAt: Date | null) =>
    db
      .select({ name: organization.name, createdAt: organization.createdAt })
      .from(organization)
      .where(eq(organization.id, scope.organizationId))
      .limit(1)
      .pipe(
        Effect.orDie,
        Effect.flatMap(([row]) =>
          row
            ? Effect.succeed({
                id: scope.organizationId,
                slug: scope.orgSlug,
                name: row.name,
                role: scope.role,
                permissions: scope.permissions.grants,
                createdAt: row.createdAt,
                deletedAt,
                purgeAt: deletedAt ? purgeAtFor(deletedAt) : null
              })
            : Effect.die("organization disappeared while in scope")
        )
      )

  const myOrgs = Effect.fn("Org.myOrgs")(function* (userId: string) {
    const rows = yield* db
      .select({
        slug: organization.slug,
        name: organization.name,
        role: member.role
      })
      .from(member)
      .innerJoin(organization, eq(member.organizationId, organization.id))
      .where(and(eq(member.userId, userId), isNull(organization.deletedAt)))
      .pipe(Effect.orDie)
    return rows.map((row) => ({
      slug: row.slug,
      name: row.name,
      role: makeRole(row.role)
    }))
  })

  const get = Effect.fn("Org.get")(function* () {
    const scope = yield* OrgScope
    return yield* detail(scope, scope.deletedAt)
  })

  const softDelete = Effect.fn("Org.softDelete")(function* () {
    const scope = yield* OrgScope
    const now = DateTime.toDate(yield* DateTime.now)
    yield* db
      .update(organization)
      .set({ deletedAt: now })
      .where(
        and(
          eq(organization.id, scope.organizationId),
          isNull(organization.deletedAt)
        )
      )
      .pipe(Effect.orDie)
    yield* invalidateAccess
    return yield* detail(scope, now)
  })

  const restore = Effect.fn("Org.restore")(function* () {
    const scope = yield* OrgScope
    if (!scope.deletedAt) {
      return yield* new OrgRestoreRejected({ kind: "not_deleted" })
    }
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now)
    if (nowMs > purgeAtFor(scope.deletedAt).getTime()) {
      return yield* new OrgRestoreRejected({ kind: "grace_expired" })
    }
    yield* db
      .update(organization)
      .set({ deletedAt: null })
      .where(
        and(
          eq(organization.id, scope.organizationId),
          eq(organization.deletedAt, scope.deletedAt)
        )
      )
      .pipe(Effect.orDie)
    yield* invalidateAccess
    return yield* detail(scope, null)
  })

  return Org.of({ myOrgs, get, softDelete, restore })
})

export const layer = Layer.effect(Org, make)
