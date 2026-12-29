import { Db } from "@pp/db"
import { organization, projectIndex, ticketIndex } from "@pp/db/schema"
import { TicketRank } from "@pp/shared"
import { count, eq, sql } from "drizzle-orm"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"

import * as GroupDocs from "../groups/GroupDocs"
import type { Frontmatter } from "../markdown/fileContent"
import * as Markdown from "../markdown/Markdown"
import { initialRankOrder } from "./rankBackfill"
import { ranksBetween } from "./ranks"
import * as TicketIndexMaintenance from "./TicketIndexMaintenance"
import type { TicketProject } from "./ticketProject"

const rankOf = (data: Frontmatter) =>
  Predicate.isString(data.rank) && data.rank !== "" ? data.rank : null

const timeOf = (value: Frontmatter[string]) =>
  value instanceof Date
    ? value.getTime()
    : Predicate.isString(value)
      ? Date.parse(value)
      : 0

const backfillProject = (project: TicketProject, ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const markdown = yield* Markdown.Markdown
    const groupDocs = yield* GroupDocs.GroupDocs
    const { orgSlug, slug } = project
    const files = yield* Effect.forEach(
      ids,
      (id) =>
        markdown.readTicketParts(orgSlug, slug, id).pipe(
          Effect.map((parts) => [{ id, parts }]),
          Effect.catchTag("NotFound", () => Effect.succeed([]))
        ),
      { concurrency: 8 }
    ).pipe(Effect.map((reads) => reads.flat()))
    const unranked = files.filter(({ parts }) => rankOf(parts.data) === null)
    if (unranked.length === 0) return 0
    const groupIds = yield* groupDocs.listIds(orgSlug, slug)
    const groups = yield* Effect.forEach(
      groupIds,
      (id) =>
        groupDocs.read(orgSlug, slug, id).pipe(
          Effect.map((group) => [group]),
          Effect.catchTag("NotFound", () => Effect.succeed([]))
        ),
      { concurrency: 8 }
    ).pipe(Effect.map((reads) => reads.flat()))
    const top = files
      .flatMap(({ parts }) => rankOf(parts.data) ?? [])
      .toSorted()[0]
    const order = initialRankOrder(
      groups,
      unranked.map(({ id, parts }) => ({
        id,
        createdAt: timeOf(parts.data.createdAt),
        sprint: Predicate.isString(parts.data.sprint) ? parts.data.sprint : null
      })),
      yield* DateTime.nowAsDate
    )
    const ranks = ranksBetween(
      { lower: null, upper: top === undefined ? null : TicketRank.make(top) },
      order.length
    )
    const byId = new Map(unranked.map((file) => [file.id, file.parts]))
    yield* Effect.forEach(
      order,
      (id, index) => {
        const parts = byId.get(id)
        return parts === undefined
          ? Effect.void
          : markdown.writeTicketWithRegion(
              orgSlug,
              slug,
              id,
              { ...parts.data, rank: ranks[index] },
              parts.description,
              parts.region
            )
      },
      { concurrency: 8, discard: true }
    )
    yield* Effect.logInfo("backfilled ticket ranks", {
      orgSlug,
      slug,
      count: order.length
    })
    return order.length
  })

export const backfillTicketRanks = Effect.gen(function* () {
  const db = yield* Db
  const markdown = yield* Markdown.Markdown
  const maintenance = yield* TicketIndexMaintenance.TicketIndexMaintenance
  const projects = yield* db
    .select({
      orgSlug: organization.slug,
      organizationId: projectIndex.organizationId,
      projectId: projectIndex.id,
      slug: projectIndex.slug,
      indexed: count(ticketIndex.ticketId),
      unranked:
        sql<number>`count(*) filter (where ${ticketIndex.rank} = '')`.mapWith(
          Number
        )
    })
    .from(projectIndex)
    .innerJoin(organization, eq(organization.id, projectIndex.organizationId))
    .leftJoin(ticketIndex, eq(ticketIndex.projectId, projectIndex.id))
    .groupBy(organization.slug, projectIndex.organizationId, projectIndex.id)
    .pipe(Effect.orDie)
  yield* Effect.forEach(
    projects,
    ({ indexed, unranked, ...project }) =>
      Effect.gen(function* () {
        const ids = yield* markdown.listTicketIds(project.orgSlug, project.slug)
        if (unranked === 0 && ids.length <= indexed) return
        const written = yield* backfillProject(project, ids)
        if (written > 0 || unranked > 0) {
          yield* maintenance.rebuildProject(project)
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("ticket rank backfill failed", cause).pipe(
            Effect.annotateLogs({
              orgSlug: project.orgSlug,
              slug: project.slug
            })
          )
        )
      ),
    { concurrency: 8, discard: true }
  )
})

export const TicketRankBackfillLive = Layer.effectDiscard(backfillTicketRanks)
