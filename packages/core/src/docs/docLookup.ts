import type { Db } from "@pp/db"
import { docIndex, docSpace, projectIndex } from "@pp/db/schema"
import { type DocId, NotFound } from "@pp/shared"
import { and, eq } from "drizzle-orm"
import * as Effect from "effect/Effect"

import {
  type DocOrg,
  type DocSpace,
  isSpace,
  projectDocSpace,
  spaceOwner
} from "./docSpace"

export const findDoc = Effect.fn("docs.findDoc")(function* (
  db: Db["Service"],
  { orgSlug, organizationId }: DocOrg,
  id: DocId
) {
  const [found] = yield* db
    .select({
      row: docIndex,
      kind: docSpace.kind,
      userId: docSpace.userId,
      projectId: docSpace.projectId,
      slug: projectIndex.slug
    })
    .from(docIndex)
    .innerJoin(docSpace, eq(docSpace.id, docIndex.spaceId))
    .leftJoin(projectIndex, eq(projectIndex.id, docSpace.projectId))
    .where(
      and(eq(docIndex.organizationId, organizationId), eq(docIndex.docId, id))
    )
    .pipe(Effect.orDie)
  if (found === undefined) return yield* new NotFound()
  const { row, kind, userId, projectId, slug } = found
  const org = { orgSlug, organizationId }
  let space: DocSpace | null = null
  if (kind === "general") space = { ...org, kind }
  if (kind === "personal" && userId !== null) space = { ...org, kind, userId }
  if (kind === "project" && projectId !== null && slug !== null)
    space = projectDocSpace({ ...org, projectId, slug })
  return space === null
    ? yield* Effect.die(new Error(`doc ${id} has a broken space`))
    : { row, space }
})

const findSpaceId = (db: Db["Service"], space: DocSpace) =>
  db
    .select({ id: docSpace.id })
    .from(docSpace)
    .where(isSpace(space))
    .pipe(
      Effect.orDie,
      Effect.map((rows) => rows.at(0)?.id)
    )

export const ensureSpaceId = Effect.fn("docs.ensureSpaceId")(function* (
  db: Db["Service"],
  space: DocSpace
) {
  const found = yield* findSpaceId(db, space)
  if (found !== undefined) return found
  yield* db
    .insert(docSpace)
    .values({ organizationId: space.organizationId, ...spaceOwner(space) })
    .onConflictDoNothing()
    .pipe(Effect.orDie)
  const added = yield* findSpaceId(db, space)
  return added ?? (yield* Effect.die(new Error("doc space was not added")))
})
