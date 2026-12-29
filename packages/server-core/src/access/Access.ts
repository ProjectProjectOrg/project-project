import { Effective, Org } from "@pp/access/roles"
import { Db } from "@pp/db"
import { publishedProject } from "@pp/db/projectVisibility"
import {
  member,
  organization,
  projectIndex,
  projectMember
} from "@pp/db/schema"
import {
  CurrentUser,
  type DocId,
  type DocSpaceRef,
  NotFound,
  OrgRole,
  OrgScope,
  type ProjectScope,
  Role
} from "@pp/shared"
import { and, eq, isNull, type SQL } from "drizzle-orm"
import * as Arr from "effect/Array"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import { findDoc } from "../docs/docLookup"
import type { DocAccess, DocSpace } from "../docs/docSpace"
import {
  generalSpace,
  orgDocAccess,
  personalSpace,
  readableProjectDocs
} from "./docAccess"
import { projectMemberOf, projectScopeOf } from "./projectScope"

export type OrgLookup = Readonly<{ includeDeleted?: boolean }>

export class Access extends Context.Service<
  Access,
  Readonly<{
    org: (
      orgSlug: string,
      lookup?: OrgLookup
    ) => Effect.Effect<OrgScope["Service"], NotFound, CurrentUser>
    project: (
      orgSlug: string,
      slug: string
    ) => Effect.Effect<ProjectScope["Service"], NotFound, CurrentUser>
    projectsInOrg: () => Effect.Effect<
      ReadonlyArray<ProjectScope["Service"]>,
      never,
      OrgScope
    >
    projectById: (
      projectId: string
    ) => Effect.Effect<Option.Option<ProjectScope["Service"]>, never, OrgScope>
    docSpaces: () => Effect.Effect<ReadonlyArray<DocAccess>, never, OrgScope>
    docSpace: (
      orgSlug: string,
      ref: DocSpaceRef
    ) => Effect.Effect<DocAccess, NotFound, CurrentUser>
    doc: (
      orgSlug: string,
      id: DocId
    ) => Effect.Effect<DocAccess, NotFound, CurrentUser>
  }>
>()("@pp/server-core/access/Access") {}

const decodeOrgRole = Schema.decodeUnknownEffect(OrgRole)

const decodeRole = Schema.decodeUnknownEffect(Schema.NullOr(Role))

const orNotFound = (access: Option.Option<DocAccess>) =>
  Effect.fromOption(access).pipe(Effect.mapError(() => new NotFound()))

const make = Effect.gen(function* () {
  const db = yield* Db

  const org = Effect.fn("Access.org")(function* (
    orgSlug: string,
    lookup?: OrgLookup
  ) {
    const user = yield* CurrentUser
    const [row] = yield* db
      .select({
        organizationId: organization.id,
        role: member.role,
        deletedAt: organization.deletedAt
      })
      .from(organization)
      .innerJoin(
        member,
        and(
          eq(member.organizationId, organization.id),
          eq(member.userId, user.id)
        )
      )
      .where(eq(organization.slug, orgSlug))
      .limit(1)
      .pipe(Effect.orDie)
    if (!row || (row.deletedAt !== null && !lookup?.includeDeleted)) {
      return yield* new NotFound()
    }
    const role = yield* decodeOrgRole(row.role).pipe(Effect.orDie)
    return {
      userId: user.id,
      organizationId: row.organizationId,
      orgSlug,
      role,
      deletedAt: row.deletedAt,
      permissions: Org.orgRoles[role]
    }
  })

  const project = Effect.fn("Access.project")(function* (
    orgSlug: string,
    slug: string
  ) {
    const user = yield* CurrentUser
    const [row] = yield* db
      .select({
        projectId: projectIndex.id,
        organizationId: organization.id,
        orgRole: member.role,
        role: projectMember.roleId
      })
      .from(projectIndex)
      .innerJoin(
        organization,
        and(
          eq(organization.id, projectIndex.organizationId),
          eq(organization.slug, orgSlug),
          isNull(organization.deletedAt)
        )
      )
      .innerJoin(
        member,
        and(
          eq(member.organizationId, organization.id),
          eq(member.userId, user.id)
        )
      )
      .leftJoin(
        projectMember,
        and(
          eq(projectMember.projectId, projectIndex.id),
          eq(projectMember.userId, user.id)
        )
      )
      .where(and(eq(projectIndex.slug, slug), publishedProject()))
      .limit(1)
      .pipe(Effect.orDie)
    if (!row) return yield* new NotFound()
    const orgRole = yield* decodeOrgRole(row.orgRole).pipe(Effect.orDie)
    const role = yield* decodeRole(row.role).pipe(Effect.orDie)
    const permissions = Effective.roleOnProject(orgRole, role)
    if (Option.isNone(permissions)) return yield* new NotFound()
    return {
      userId: user.id,
      organizationId: row.organizationId,
      orgSlug,
      orgRole,
      projectId: row.projectId,
      slug,
      role,
      permissions: permissions.value
    }
  })

  const visibleProjectRows = (scope: OrgScope["Service"], where?: SQL) =>
    db
      .select({
        projectId: projectIndex.id,
        slug: projectIndex.slug,
        role: projectMember.roleId
      })
      .from(projectIndex)
      .leftJoin(projectMember, projectMemberOf(scope))
      .where(
        and(
          eq(projectIndex.organizationId, scope.organizationId),
          publishedProject(),
          where
        )
      )
      .pipe(Effect.orDie)

  const projectsInOrg = Effect.fn("Access.projectsInOrg")(function* () {
    const scope = yield* OrgScope
    const rows = yield* visibleProjectRows(scope)
    return yield* Effect.forEach(rows, (row) =>
      projectScopeOf(scope, row)
    ).pipe(Effect.map(Arr.getSomes))
  })

  const projectById = Effect.fn("Access.projectById")(function* (
    projectId: string
  ) {
    const scope = yield* OrgScope
    const [row] = yield* visibleProjectRows(
      scope,
      eq(projectIndex.id, projectId)
    )
    return row === undefined ? Option.none() : yield* projectScopeOf(scope, row)
  })

  const accessTo = (scope: OrgScope["Service"], space: DocSpace) =>
    space.kind === "project"
      ? project(scope.orgSlug, space.slug).pipe(
          Effect.flatMap((found) => orNotFound(readableProjectDocs(found)))
        )
      : orNotFound(orgDocAccess(scope, space))

  const docSpaces = Effect.fn("Access.docSpaces")(function* () {
    const scope = yield* OrgScope
    const projects = yield* projectsInOrg()
    return Arr.getSomes([
      orgDocAccess(scope, personalSpace(scope)),
      orgDocAccess(scope, generalSpace(scope)),
      ...projects
        .toSorted((a, b) => a.slug.localeCompare(b.slug))
        .map(readableProjectDocs)
    ])
  })

  const docSpace = Effect.fn("Access.docSpace")(function* (
    orgSlug: string,
    ref: DocSpaceRef
  ) {
    if (ref.kind === "project")
      return yield* project(orgSlug, ref.projectSlug).pipe(
        Effect.flatMap((found) => orNotFound(readableProjectDocs(found)))
      )
    const scope = yield* org(orgSlug)
    return yield* accessTo(
      scope,
      ref.kind === "personal" ? personalSpace(scope) : generalSpace(scope)
    )
  })

  const doc = Effect.fn("Access.doc")(function* (orgSlug: string, id: DocId) {
    const scope = yield* org(orgSlug)
    const { space } = yield* findDoc(db, scope, id)
    return yield* accessTo(scope, space)
  })

  return Access.of({
    org,
    project,
    projectsInOrg,
    projectById,
    docSpaces,
    docSpace,
    doc
  })
})

export const layer = Layer.effect(Access, make)
