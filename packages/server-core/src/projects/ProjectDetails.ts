import { Effective, Project } from "@pp/access/roles"
import { Db } from "@pp/db"
import {
  invitation,
  organizationGithubIntegration,
  organizationIntegration,
  projectGithubRepository,
  projectIndex,
  projectIntegrationLink,
  projectInviteGrant
} from "@pp/db/schema"
import {
  AssignableRole,
  NotFound,
  ProjectColor,
  ProjectIcon,
  ProjectKey,
  ProjectScope,
  Role,
  UserId,
  type GithubConnection,
  type Member,
  type PendingProjectMember,
  type ProjectDetail
} from "@pp/shared"
import { and, asc, eq, gt, sql } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import type * as ProjectGithub from "../github/ProjectGithub"
import type * as Markdown from "../markdown/Markdown"
import * as ProjectDocs from "./ProjectDocs"
import { readProjectDocument } from "./readProjectDocument"

const decodeUserId = Schema.decodeSync(UserId)
const makeRole = Schema.decodeUnknownSync(Role)
const makeAssignableRole = Schema.decodeUnknownSync(AssignableRole)
const makeProjectKey = Schema.decodeUnknownSync(ProjectKey)
const makeProjectIcon = Schema.decodeUnknownSync(ProjectIcon)
const makeProjectColor = Schema.decodeUnknownSync(ProjectColor)

type ProjectIndexRow = typeof projectIndex.$inferSelect

export type FrontmatterWrite = Omit<
  ProjectDocs.ProjectDocumentWrite,
  "org" | "slug" | "github" | "githubRepos"
> &
  Readonly<{ connection: ReadonlyArray<GithubConnection> }>

export const githubIntegrationsByProject = Effect.fn(
  "ProjectDetails.githubIntegrationsByProject"
)(function* (db: Db["Service"], projectIds: ReadonlyArray<string>) {
  const byProject = new Map<
    string,
    Array<ProjectGithub.ProjectGithubIntegration>
  >()
  if (projectIds.length === 0) return byProject
  const rows = yield* db
    .select({
      projectIntegrationLinkId: projectIntegrationLink.id,
      organizationId: projectIntegrationLink.organizationId,
      projectId: projectIntegrationLink.projectId,
      projectSlug: projectIndex.slug,
      installationId: organizationGithubIntegration.installationId,
      repoId: projectGithubRepository.repoId,
      repoOwner: projectGithubRepository.repoOwner,
      repoName: projectGithubRepository.repoName,
      defaultBaseBranch: projectGithubRepository.defaultBranch
    })
    .from(projectIntegrationLink)
    .innerJoin(
      projectIndex,
      eq(projectIndex.id, projectIntegrationLink.projectId)
    )
    .innerJoin(
      projectGithubRepository,
      eq(
        projectGithubRepository.projectIntegrationLinkId,
        projectIntegrationLink.id
      )
    )
    .innerJoin(
      organizationIntegration,
      eq(
        organizationIntegration.id,
        projectIntegrationLink.organizationIntegrationId
      )
    )
    .innerJoin(
      organizationGithubIntegration,
      eq(
        organizationGithubIntegration.organizationIntegrationId,
        organizationIntegration.id
      )
    )
    .where(
      and(
        sql`${projectIntegrationLink.projectId} = any(${sql.param([...projectIds])}::uuid[])`,
        eq(projectIntegrationLink.provider, "github"),
        eq(projectIntegrationLink.status, "active"),
        eq(projectGithubRepository.status, "active"),
        eq(organizationIntegration.status, "active")
      )
    )
    .orderBy(
      asc(projectIntegrationLink.connectedAt),
      asc(projectIntegrationLink.id)
    )
    .pipe(Effect.orDie)
  for (const row of rows) {
    const integrations = byProject.get(row.projectId) ?? []
    integrations.push({ ...row, isDefault: integrations.length === 0 })
    byProject.set(row.projectId, integrations)
  }
  return byProject
})

type ProjectParts = Readonly<{
  indexRow: ProjectIndexRow
  file: Pick<
    Effect.Success<ReturnType<typeof readProjectDocument>>,
    "body" | "setup" | "estimation" | "links"
  >
  connection: ReadonlyArray<GithubConnection>
}>

export const presentDetail = (
  scope: ProjectScope["Service"],
  {
    indexRow,
    file,
    connection,
    members,
    pendingMembers
  }: ProjectParts & Pick<ProjectDetail, "members" | "pendingMembers">
) => {
  const readsGithub = scope.permissions.can({ github: ["read"] })
  return {
    org: scope.orgSlug,
    slug: indexRow.slug,
    key: makeProjectKey(indexRow.key),
    name: indexRow.name,
    icon: makeProjectIcon(indexRow.icon),
    color: makeProjectColor(indexRow.color),
    tone: indexRow.tone,
    colors: indexRow.colors.map((color) => makeProjectColor(color)),
    createdBy: indexRow.createdBy,
    createdAt: indexRow.createdAt,
    github: readsGithub ? (connection[0] ?? null) : null,
    githubRepos: readsGithub ? connection : [],
    banner: indexRow.banner ?? null,
    iconImage: indexRow.iconImage ?? null,
    setup: file.setup,
    estimation: file.estimation,
    body: file.body,
    links: file.links,
    nextTicketNumber: indexRow.nextTicketNumber,
    members,
    pendingMembers: scope.permissions.can({ members: ["manage"] })
      ? pendingMembers
      : [],
    permissions: scope.permissions.grants
  }
}

export const frontmatterOf = ({ indexRow, file, connection }: ProjectParts) =>
  ({
    name: indexRow.name,
    icon: indexRow.icon,
    color: indexRow.color,
    createdBy: indexRow.createdBy,
    createdAt: indexRow.createdAt,
    key: makeProjectKey(indexRow.key),
    body: file.body,
    connection,
    setup: file.setup,
    estimation: file.estimation,
    links: file.links
  }) satisfies FrontmatterWrite

const rescoped = (
  scope: ProjectScope["Service"],
  members: ReadonlyArray<Member>
) => {
  const role =
    members.find((candidate) => candidate.id === scope.userId)?.role ?? null
  return {
    ...scope,
    role,
    permissions: Effective.roleOnProject(scope.orgRole, role).pipe(
      Option.getOrElse(() => Project.projectStatement.role({}))
    )
  }
}

export class ProjectDetails extends Context.Service<
  ProjectDetails,
  Readonly<{
    withWriteLock: <A, E, R>(
      projectId: string,
      effect: Effect.Effect<A, E, R>
    ) => Effect.Effect<A, Exclude<E, Readonly<{ _tag: "SqlError" }>>, R>
    current: Effect.Effect<
      Readonly<{ scope: ProjectScope["Service"]; indexRow: ProjectIndexRow }>,
      NotFound,
      ProjectScope
    >
    members: (projectId: string) => Effect.Effect<ReadonlyArray<Member>>
    pendingMembers: (
      projectId: string
    ) => Effect.Effect<ReadonlyArray<PendingProjectMember>>
    githubIntegrations: (
      projectId: string
    ) => Effect.Effect<ReadonlyArray<ProjectGithub.ProjectGithubIntegration>>
    githubConnection: (
      indexRow: ProjectIndexRow
    ) => Effect.Effect<ReadonlyArray<GithubConnection>>
    writeFrontmatter: (
      orgSlug: string,
      slug: string,
      document: FrontmatterWrite
    ) => Effect.Effect<void, Markdown.MarkdownError>
    replay: Effect.Effect<
      ProjectDetail,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
  }>
>()("@pp/server-core/projects/ProjectDetails") {}

const make = Effect.gen(function* () {
  const db = yield* Db
  const projectDocs = yield* ProjectDocs.ProjectDocs

  const withProjectWriteLock = Effect.fn("ProjectDetails.withWriteLock")(
    function* <A, E, R>(projectId: string, effect: Effect.Effect<A, E, R>) {
      return yield* db
        .transaction(() =>
          Effect.gen(function* () {
            yield* db
              .select({ id: projectIndex.id })
              .from(projectIndex)
              .where(eq(projectIndex.id, projectId))
              .for("update")
              .pipe(Effect.orDie)
            return yield* effect
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die))
    }
  )

  const inScope = Effect.gen(function* () {
    const scope = yield* ProjectScope
    const indexRow = yield* db.query.projectIndex
      .findFirst({ where: { id: scope.projectId } })
      .pipe(Effect.orDie)
    return indexRow ? { scope, indexRow } : yield* new NotFound()
  })

  const loadMembers = Effect.fn("ProjectDetails.members")(function* (
    projectId: string
  ) {
    return yield* db.query.projectMember
      .findMany({
        where: {
          projectId
        },
        columns: { roleId: true },
        with: {
          user: {
            columns: {
              id: true,
              username: true,
              name: true,
              email: true,
              image: true
            }
          }
        }
      })
      .pipe(
        Effect.map((rows) =>
          rows.map((r) => ({
            id: decodeUserId(r.user.id),
            username: r.user.username,
            name: r.user.name,
            email: r.user.email,
            image: r.user.image,
            role: makeRole(r.roleId)
          }))
        ),
        Effect.orDie
      )
  })

  const loadPendingMembers = Effect.fn("ProjectDetails.pendingMembers")(
    function* (projectId: string) {
      return yield* DateTime.nowAsDate.pipe(
        Effect.flatMap((now) =>
          db
            .select({
              invitationId: projectInviteGrant.invitationId,
              email: invitation.email,
              role: projectInviteGrant.roleId,
              expiresAt: invitation.expiresAt
            })
            .from(projectInviteGrant)
            .innerJoin(
              invitation,
              eq(invitation.id, projectInviteGrant.invitationId)
            )
            .where(
              and(
                eq(projectInviteGrant.projectId, projectId),
                eq(invitation.status, "pending"),
                gt(invitation.expiresAt, now)
              )
            )
            .orderBy(asc(invitation.email))
        ),
        Effect.map((rows) =>
          rows.map((row) => ({
            invitationId: row.invitationId,
            email: row.email,
            role: makeAssignableRole(row.role),
            expiresAt: row.expiresAt
          }))
        ),
        Effect.orDie
      )
    }
  )

  const loadGithubIntegrations = Effect.fn("ProjectDetails.githubIntegrations")(
    function* (projectId: string) {
      const byProject = yield* githubIntegrationsByProject(db, [projectId])
      return byProject.get(projectId) ?? []
    }
  )

  const loadGithubConnection = Effect.fn("ProjectDetails.githubConnection")(
    function* (indexRow: typeof projectIndex.$inferSelect) {
      return yield* loadGithubIntegrations(indexRow.id).pipe(
        Effect.map((rows) =>
          rows.map((row) => ({
            repoId: row.repoId,
            repoOwner: row.repoOwner,
            repoName: row.repoName,
            defaultBaseBranch: row.defaultBaseBranch
          }))
        )
      )
    }
  )

  const syncFrontmatter = Effect.fn("ProjectDetails.writeFrontmatter")(
    function* (
      orgSlug: string,
      slug: string,
      { connection, ...document }: FrontmatterWrite
    ) {
      return yield* projectDocs.write(orgSlug, slug, {
        ...document,
        org: orgSlug,
        slug,
        github: connection[0] ?? null,
        githubRepos: connection
      })
    }
  )

  const replayDetail = Effect.flatMap(ProjectScope, (current) =>
    withProjectWriteLock(
      current.projectId,
      Effect.gen(function* () {
        const { scope, indexRow } = yield* inScope
        const { orgSlug, slug } = scope
        const file = yield* readProjectDocument({
          db,
          docs: projectDocs,
          project: scope,
          indexed: indexRow
        })
        const connection = yield* loadGithubConnection(indexRow)
        const members = yield* loadMembers(indexRow.id)
        const pendingMembers = yield* loadPendingMembers(indexRow.id)
        const parts = { indexRow, file, connection }
        yield* syncFrontmatter(orgSlug, slug, frontmatterOf(parts))
        return presentDetail(rescoped(scope, members), {
          ...parts,
          members,
          pendingMembers
        })
      })
    )
  )

  return ProjectDetails.of({
    withWriteLock: withProjectWriteLock,
    current: inScope,
    members: loadMembers,
    pendingMembers: loadPendingMembers,
    githubIntegrations: loadGithubIntegrations,
    githubConnection: loadGithubConnection,
    writeFrontmatter: syncFrontmatter,
    replay: replayDetail
  })
})

export const layer = Layer.effect(ProjectDetails, make)
