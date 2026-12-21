// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import { it } from "@effect/vitest"
import { Db, DbLive, PgLive } from "@pp/db"
import {
  member,
  organization,
  projectIndex,
  projectMember,
  projectStatus,
  user
} from "@pp/db/schema"
import { CurrentUser, UserId } from "@pp/shared"
import { eq } from "drizzle-orm"
import * as DateTime from "effect/DateTime"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schedule from "effect/Schedule"
import { describe, expect } from "vitest"

import * as Access from "../access/Access"
import * as FinishedStatuses from "../projects/FinishedStatuses"
import * as MetadataCache from "./MetadataCache"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

if (databaseUrl) {
  const url = new URL(databaseUrl)
  if (
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !url.pathname.startsWith("/projectproject_effect_v4_")
  ) {
    throw new Error("Test requires an isolated local database")
  }
  process.env.DATABASE_URL = databaseUrl
}

const DatabaseLive = DbLive.pipe(Layer.provideMerge(PgLive))
const CacheLive = MetadataCache.MetadataCache.layer.pipe(
  Layer.provideMerge(DatabaseLive)
)
const TestLayer = Layer.mergeAll(
  Access.layer,
  FinishedStatuses.FinishedStatuses.layer
).pipe(Layer.provideMerge(CacheLive))

const waitUntilEpochAdvances = (
  cache: MetadataCache.MetadataCache["Service"],
  domain: MetadataCache.MetaCacheDomain,
  before: number
) =>
  Effect.sync(() => cache.epoch(domain)).pipe(
    Effect.repeat({
      schedule: Schedule.spaced("10 millis"),
      until: (current) => current > before
    }),
    Effect.timeout("3 seconds")
  )

describe.skipIf(!databaseUrl)("MetadataCache Postgres", () => {
  it.live(
    "caches reads and invalidates access and statuses domains via Postgres triggers",
    () =>
      Effect.gen(function* () {
        const db = yield* Db
        const cache = yield* MetadataCache.MetadataCache
        const access = yield* Access.Access
        const finished = yield* FinishedStatuses.FinishedStatuses
        yield* cache.ready

        const suffix = randomUUID().slice(0, 8)
        const userId = `u-${suffix}`
        const orgId = `org-${suffix}`
        const orgSlug = `org-${suffix}`
        const projectId = randomUUID()
        const projectSlug = `proj-${suffix}`
        const now = yield* DateTime.nowAsDate

        yield* db.insert(user).values({
          id: userId,
          name: "Cache Test User",
          email: `${userId}@example.test`,
          emailVerified: true,
          createdAt: now,
          updatedAt: now
        })
        yield* db.insert(organization).values({
          id: orgId,
          name: "Cache Org",
          slug: orgSlug,
          createdAt: now
        })
        yield* db.insert(member).values({
          id: `mem-${suffix}`,
          organizationId: orgId,
          userId,
          role: "member",
          createdAt: now
        })
        yield* db.insert(projectIndex).values({
          id: projectId,
          organizationId: orgId,
          slug: projectSlug,
          key: `C${suffix.slice(0, 3).toUpperCase()}`,
          name: "Cache Project",
          icon: "Folder",
          color: "#4f46e5",
          createdBy: userId,
          createdAt: now,
          publishedAt: now
        })
        yield* db.insert(projectMember).values({
          projectId,
          organizationId: orgId,
          userId,
          roleId: "developer",
          createdAt: now
        })
        yield* db.insert(projectStatus).values({
          projectId,
          slug: "done",
          label: "Done",
          icon: "Check",
          color: "#10b981",
          phase: "finished",
          orderKey: "a0",
          createdBy: userId
        })

        const viewer = {
          id: UserId.make(userId),
          name: "Cache Test User",
          email: `${userId}@example.test`,
          image: null,
          username: null,
          createdAt: now
        }

        const firstScope = yield* access
          .project(orgSlug, projectSlug)
          .pipe(Effect.provideService(CurrentUser, viewer))
        expect(firstScope.role).toBe("developer")

        const accessEpochBefore = cache.epoch("access")
        yield* db
          .update(projectMember)
          .set({ roleId: "pm" })
          .where(eq(projectMember.projectId, projectId))

        yield* waitUntilEpochAdvances(cache, "access", accessEpochBefore)

        const secondScope = yield* access
          .project(orgSlug, projectSlug)
          .pipe(Effect.provideService(CurrentUser, viewer))
        expect(secondScope.role).toBe("pm")

        const firstFinished = yield* finished.forProject(orgSlug, projectSlug)
        expect(firstFinished.has("shipped")).toBe(false)

        const statusEpochBefore = cache.epoch("statuses")
        yield* db.insert(projectStatus).values({
          projectId,
          slug: "shipped",
          label: "Shipped",
          icon: "Check",
          color: "#10b981",
          phase: "finished",
          orderKey: "a1",
          createdBy: userId
        })

        yield* waitUntilEpochAdvances(cache, "statuses", statusEpochBefore)

        const secondFinished = yield* finished.forProject(orgSlug, projectSlug)
        expect(secondFinished.has("shipped")).toBe(true)
      }).pipe(Effect.provide(TestLayer), Effect.scoped)
  )

  it.live(
    "does not populate cache with an in-flight load that raced an invalidation",
    () =>
      Effect.gen(function* () {
        const cache = yield* MetadataCache.MetadataCache
        yield* cache.ready

        const started = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const fiber = yield* Effect.forkChild(
          cache.getOrLoad(
            "github",
            "race-key",
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.as("stale-value")
            )
          )
        )
        yield* Deferred.await(started)
        yield* cache.invalidate("github")
        yield* Deferred.succeed(release, undefined)
        const result = yield* Fiber.join(fiber)
        expect(result).toBe("stale-value")
        expect(Option.isNone(cache.get("github", "race-key"))).toBe(true)
      }).pipe(Effect.provide(TestLayer), Effect.scoped)
  )
})
