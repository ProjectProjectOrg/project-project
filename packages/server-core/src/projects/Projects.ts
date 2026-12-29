import { ProjectPolicy } from "@pp/access/policies"
import { Db } from "@pp/db"
import { publishedProject } from "@pp/db/projectVisibility"
import {
  invitation,
  projectGitAutomation,
  projectIndex,
  projectKey,
  projectInviteGrant,
  projectMember,
  projectStatus
} from "@pp/db/schema"
import {
  BASELINE_STATUS_SEED,
  GIT_AUTOMATION_SEED,
  deriveProjectIdentity,
  Forbidden,
  paginateSorted,
  ProjectColor,
  ProjectIcon,
  ProjectKey,
  OrgScope,
  ProjectScope,
  ProjectIdentifierTaken,
  slugify
} from "@pp/shared"
import type {
  CreateProjectInput,
  CursorPayload,
  NotFound,
  Project,
  ProjectDetail,
  ProjectSetup,
  UpdateProjectInput,
  UpdateProjectSetupInput
} from "@pp/shared"
import { and, asc, eq, like, or } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import { projectMemberOf, projectScopeOf } from "../access/projectScope"
import type * as Markdown from "../markdown/Markdown"
import * as BannerPlaceholders from "./BannerPlaceholders"
import { notifyProjectChange } from "./projectChange"
import * as ProjectDetails from "./ProjectDetails"
import * as ProjectDocs from "./ProjectDocs"
import {
  iconImageSlots,
  replaceProjectImageReference
} from "./projectImageReferences"
import { annotateProjectTelemetry } from "./projectTelemetry"
import { readProjectDocument } from "./readProjectDocument"
import { syncProjectInvite } from "./syncProjectInvite"
import { uniqueConstraint } from "./uniqueConstraint"

const MAX_SLUG_ATTEMPTS = 100
const makeProjectKey = Schema.decodeUnknownSync(ProjectKey)
const makeProjectIcon = Schema.decodeUnknownSync(ProjectIcon)
const makeProjectColor = Schema.decodeUnknownSync(ProjectColor)
const defaultSetup = () =>
  ({
    workflowReviewedAt: null,
    invitePeopleDismissedAt: null,
    connectGithubDismissedAt: null
  }) satisfies ProjectSetup

export class Projects extends Context.Service<
  Projects,
  Readonly<{
    list: () => Effect.Effect<ReadonlyArray<Project>, never, OrgScope>
    listPaged: (
      cursor: CursorPayload | undefined,
      limit: number
    ) => Effect.Effect<
      Readonly<{ items: ReadonlyArray<Project>; nextCursor: string | null }>,
      never,
      OrgScope
    >
    create: (
      input: CreateProjectInput
    ) => Effect.Effect<Project, ProjectIdentifierTaken, OrgScope>
    get: () => Effect.Effect<
      ProjectDetail,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    key: () => Effect.Effect<ProjectKey, NotFound, ProjectScope>

    update: (
      input: UpdateProjectInput
    ) => Effect.Effect<
      ProjectDetail,
      Forbidden | NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    updateSetup: (
      input: UpdateProjectSetupInput
    ) => Effect.Effect<
      ProjectDetail,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    remove: () => Effect.Effect<void, Markdown.MarkdownError, ProjectScope>
  }>
>()("@pp/server-core/projects/Projects") {}

const make = Effect.gen(function* () {
  const db = yield* Db

  const bannerPlaceholders = yield* BannerPlaceholders.BannerPlaceholders

  const projectDocs = yield* ProjectDocs.ProjectDocs
  const {
    withWriteLock: withProjectWriteLock,
    current: inScope,
    members: loadMembers,
    pendingMembers: loadPendingMembers,
    githubConnection: loadGithubConnection,
    writeFrontmatter: syncFrontmatter
  } = yield* ProjectDetails.ProjectDetails

  const findFreeSlug = (organizationId: string, base: string) =>
    Effect.gen(function* () {
      const safeBase = base.length > 0 ? base : "project"
      const rows = yield* db
        .select({ slug: projectIndex.slug })
        .from(projectIndex)
        .where(
          and(
            eq(projectIndex.organizationId, organizationId),
            or(
              eq(projectIndex.slug, safeBase),
              like(projectIndex.slug, `${safeBase}-%`)
            )
          )
        )
        .pipe(Effect.orDie)
      const taken = new Set(rows.map((row) => row.slug))
      for (let i = 0; i < MAX_SLUG_ATTEMPTS; i++) {
        const candidate = i === 0 ? safeBase : `${safeBase}-${i + 1}`
        if (!taken.has(candidate)) return candidate
      }
      return yield* Effect.die(
        new Error(`could not allocate unique slug for "${base}"`)
      )
    })

  const list = Effect.fn("Projects.list")(function* () {
    const orgScope = yield* OrgScope
    const { orgSlug, userId } = orgScope
    return yield* annotateProjectTelemetry(
      "list",
      orgSlug,
      { userId },
      Effect.gen(function* () {
        const baseSelect = {
          banner: projectIndex.banner,
          iconImage: projectIndex.iconImage,
          slug: projectIndex.slug,
          key: projectIndex.key,
          name: projectIndex.name,
          icon: projectIndex.icon,
          color: projectIndex.color,
          tone: projectIndex.tone,
          colors: projectIndex.colors,
          createdBy: projectIndex.createdBy,
          createdAt: projectIndex.createdAt
        }
        const candidates = yield* db
          .select({
            ...baseSelect,
            projectId: projectIndex.id,
            role: projectMember.roleId
          })
          .from(projectIndex)
          .leftJoin(projectMember, projectMemberOf(orgScope))
          .where(
            and(
              eq(projectIndex.organizationId, orgScope.organizationId),
              publishedProject()
            )
          )
          .orderBy(asc(projectIndex.createdAt))
          .pipe(Effect.orDie)
        const visible = yield* Effect.forEach(candidates, (row) =>
          projectScopeOf(orgScope, row)
        )
        const rows = candidates.filter((_, index) =>
          Option.isSome(visible[index])
        )
        yield* Effect.forEach(
          rows,
          (r) => bannerPlaceholders.heal(orgSlug, r.slug, r.banner),
          { discard: true }
        )
        return rows.map((r) => ({
          banner: r.banner ?? null,
          iconImage: r.iconImage ?? null,
          org: orgSlug,
          slug: r.slug,
          key: makeProjectKey(r.key),
          name: r.name,
          icon: makeProjectIcon(r.icon),
          color: makeProjectColor(r.color),
          tone: r.tone,
          colors: r.colors.map((color) => makeProjectColor(color)),
          createdBy: r.createdBy,
          createdAt: r.createdAt
        }))
      })
    )
  })

  const projectSortKey = (p: { createdAt: Date; slug: string }) =>
    `${(Number.MAX_SAFE_INTEGER - p.createdAt.getTime())
      .toString()
      .padStart(20, "0")}|${p.slug}`

  const listPaged = Effect.fn("Projects.listPaged")(function* (
    cursor: CursorPayload | undefined,
    limit: number
  ) {
    const all = yield* list()
    const sorted = [...all].toSorted((a, b) => {
      const dt = b.createdAt.getTime() - a.createdAt.getTime()
      if (dt !== 0) return dt
      return a.slug.localeCompare(b.slug)
    })
    return paginateSorted(sorted, {
      cursor,
      limit,
      sortKey: projectSortKey,
      id: (p) => p.slug
    })
  })

  const key = Effect.fn("Projects.key")(function* () {
    const { indexRow } = yield* inScope
    return makeProjectKey(indexRow.key)
  })

  const create = Effect.fn("Projects.create")(function* (
    input: CreateProjectInput
  ) {
    const { organizationId, orgSlug, userId: createdBy } = yield* OrgScope
    return yield* annotateProjectTelemetry(
      "create",
      orgSlug,
      { createdBy, projectName: input.name, projectKey: input.key },
      Effect.gen(function* () {
        const slug = yield* findFreeSlug(organizationId, slugify(input.name))
        const createdAt = yield* DateTime.nowAsDate
        const key = makeProjectKey(input.key)
        const identityRaw = deriveProjectIdentity(slug)
        const identity = {
          icon: makeProjectIcon(identityRaw.icon),
          color: makeProjectColor(identityRaw.color)
        }
        const [existingKey] = yield* db
          .select({ projectId: projectKey.projectId })
          .from(projectKey)
          .where(
            and(
              eq(projectKey.organizationId, organizationId),
              eq(projectKey.key, input.key)
            )
          )
          .pipe(Effect.orDie)
        if (existingKey) {
          return yield* new ProjectIdentifierTaken({ kind: "key" })
        }

        const row = yield* db
          .transaction(() =>
            Effect.gen(function* () {
              const [inserted] = yield* db
                .insert(projectIndex)
                .values({
                  slug,
                  key,
                  name: input.name,
                  icon: identity.icon,
                  color: identity.color,
                  createdBy,
                  createdAt,
                  publishedAt: createdAt,
                  organizationId
                })
                .returning()
                .pipe(
                  Effect.catch((cause) =>
                    uniqueConstraint(
                      cause,
                      "project_index_organization_key_uidx"
                    )
                      ? Effect.fail(new ProjectIdentifierTaken({ kind: "key" }))
                      : Effect.die(cause)
                  )
                )

              yield* db
                .insert(projectKey)
                .values({
                  organizationId,
                  key,
                  projectId: inserted.id,
                  current: true
                })
                .pipe(
                  Effect.catch((cause) =>
                    uniqueConstraint(cause, "project_key_pkey")
                      ? Effect.fail(new ProjectIdentifierTaken({ kind: "key" }))
                      : Effect.die(cause)
                  )
                )

              yield* db
                .insert(projectMember)
                .values({
                  projectId: inserted.id,
                  organizationId,
                  userId: createdBy,
                  roleId: "pm"
                })
                .pipe(Effect.orDie)

              yield* db
                .insert(projectStatus)
                .values(
                  BASELINE_STATUS_SEED.map((baseline) => ({
                    projectId: inserted.id,
                    slug: baseline.slug,
                    label: baseline.label,
                    icon: baseline.icon,
                    color: baseline.color,
                    phase: baseline.phase,
                    orderKey: baseline.orderKey,
                    description: baseline.description,
                    createdBy
                  }))
                )
                .pipe(Effect.orDie)

              yield* db
                .insert(projectGitAutomation)
                .values(
                  GIT_AUTOMATION_SEED.map((rule) => ({
                    projectId: inserted.id,
                    event: rule.event,
                    statusSlug: rule.statusSlug
                  }))
                )
                .pipe(Effect.orDie)
              return inserted
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die))

        const rollback = db
          .delete(projectIndex)
          .where(eq(projectIndex.id, row.id))
          .pipe(Effect.orDie)

        yield* syncFrontmatter(orgSlug, slug, {
          name: input.name,
          icon: identity.icon,
          color: identity.color,
          createdBy,
          createdAt,
          key,
          body: `# ${input.name}\n`,
          connection: [],
          setup: defaultSetup(),
          estimation: "off",
          links: []
        }).pipe(
          Effect.catch((cause) =>
            rollback.pipe(Effect.andThen(Effect.die(cause)))
          )
        )

        return {
          org: orgSlug,
          slug: row.slug,
          key: makeProjectKey(row.key),
          name: row.name,
          icon: makeProjectIcon(row.icon),
          color: makeProjectColor(row.color),
          tone: row.tone,
          colors: row.colors.map((color) => makeProjectColor(color)),
          createdBy: row.createdBy,
          createdAt: row.createdAt,
          banner: null,
          iconImage: null
        }
      })
    )
  })

  const get = Effect.fn("Projects.get")(function* () {
    const { scope, indexRow } = yield* inScope
    const { orgSlug, slug, userId } = scope
    return yield* annotateProjectTelemetry(
      "get",
      orgSlug,
      { slug, userId },
      Effect.gen(function* () {
        const [file, members, pendingMembers, connection] = yield* Effect.all(
          [
            readProjectDocument({
              db,
              docs: projectDocs,
              project: scope,
              indexed: indexRow
            }),
            loadMembers(indexRow.id),
            loadPendingMembers(indexRow.id),
            loadGithubConnection(indexRow)
          ],
          { concurrency: "unbounded" }
        )
        yield* bannerPlaceholders.heal(orgSlug, slug, indexRow.banner)
        return ProjectDetails.presentDetail(scope, {
          indexRow,
          file,
          connection,
          members,
          pendingMembers
        })
      })
    )
  })

  const update = Effect.fn("Projects.update")(function* (
    input: UpdateProjectInput
  ) {
    const scope = yield* ProjectScope
    const { body, links, ...settings } = input
    const docs = body !== undefined || links !== undefined
    const allowed = ProjectPolicy.canUpdate(scope, {
      body: docs,
      settings:
        !docs || Object.values(settings).some((value) => value !== undefined)
    })
    if (!allowed) return yield* new Forbidden()
    const { orgSlug, slug, userId, projectId } = scope
    return yield* annotateProjectTelemetry(
      "update",
      orgSlug,
      { slug, userId },
      Effect.gen(function* () {
        const { indexRow } = yield* inScope
        const file = yield* readProjectDocument({
          db,
          docs: projectDocs,
          project: scope,
          indexed: indexRow
        })
        const connection = yield* loadGithubConnection(indexRow)

        const nextBanner =
          input.banner === undefined
            ? (indexRow.banner ?? null)
            : (input.banner ?? null)
        if (input.banner !== undefined) {
          yield* replaceProjectImageReference(db, {
            organizationId: indexRow.organizationId,
            projectId: indexRow.id,
            slot: "banner",
            attachmentId:
              nextBanner?.type === "attachment" ? nextBanner.attachmentId : null
          })
        }

        const nextIconImage =
          input.iconImage === undefined
            ? (indexRow.iconImage ?? null)
            : input.iconImage
        if (input.iconImage !== undefined) {
          const slots = iconImageSlots(nextIconImage)
          yield* db.transaction(() =>
            Effect.gen(function* () {
              yield* replaceProjectImageReference(db, {
                organizationId: indexRow.organizationId,
                projectId: indexRow.id,
                slot: "icon",
                attachmentId: slots.icon
              })
              yield* replaceProjectImageReference(db, {
                organizationId: indexRow.organizationId,
                projectId: indexRow.id,
                slot: "icon_source",
                attachmentId: slots.iconSource
              })
            })
          )
        }

        const nextFile = {
          ...file,
          body: input.body ?? file.body,
          estimation: input.estimation ?? file.estimation,
          links: links ?? file.links
        }

        const dbPatch: Partial<typeof projectIndex.$inferSelect> = {}
        if (input.banner !== undefined) dbPatch.banner = nextBanner
        if (input.iconImage !== undefined) dbPatch.iconImage = nextIconImage
        if (input.name !== undefined && input.name !== indexRow.name) {
          dbPatch.name = input.name
        }
        if (input.icon !== undefined && input.icon !== indexRow.icon) {
          dbPatch.icon = input.icon
        }
        if (input.color !== undefined && input.color !== indexRow.color) {
          dbPatch.color = input.color
        }
        if (input.tone !== undefined && input.tone !== indexRow.tone) {
          dbPatch.tone = input.tone
        }
        if (input.colors !== undefined) dbPatch.colors = input.colors
        if (nextFile.estimation !== file.estimation) {
          dbPatch.estimation = nextFile.estimation
        }
        if (Object.keys(dbPatch).length > 0) {
          yield* db
            .update(projectIndex)
            .set(dbPatch)
            .where(eq(projectIndex.id, indexRow.id))
            .pipe(Effect.orDie)
        }

        const members = yield* loadMembers(indexRow.id)
        const pendingMembers = yield* loadPendingMembers(indexRow.id)
        const parts = {
          indexRow: { ...indexRow, ...dbPatch },
          file: nextFile,
          connection
        }
        yield* syncFrontmatter(
          orgSlug,
          slug,
          ProjectDetails.frontmatterOf(parts)
        )
        if (nextFile.body !== file.body || links !== undefined)
          yield* db
            .execute(
              notifyProjectChange(indexRow.id, { kind: "project", id: null })
            )
            .pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("project change notification failed", cause)
              )
            )

        return ProjectDetails.presentDetail(scope, {
          ...parts,
          members,
          pendingMembers
        })
      }).pipe((effect) => withProjectWriteLock(projectId, effect))
    )
  })

  const updateSetup = Effect.fn("Projects.updateSetup")(function* (
    input: UpdateProjectSetupInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug, userId, projectId } = scope
    return yield* annotateProjectTelemetry(
      "updateSetup",
      orgSlug,
      { slug, userId },
      Effect.gen(function* () {
        const { indexRow } = yield* inScope
        const file = yield* readProjectDocument({
          db,
          docs: projectDocs,
          project: scope,
          indexed: indexRow
        })
        const connection = yield* loadGithubConnection(indexRow)
        const members = yield* loadMembers(indexRow.id)
        const pendingMembers = yield* loadPendingMembers(indexRow.id)
        const parts = {
          indexRow,
          file: { ...file, setup: { ...file.setup, ...input } },
          connection
        }
        yield* syncFrontmatter(
          orgSlug,
          slug,
          ProjectDetails.frontmatterOf(parts)
        )
        return ProjectDetails.presentDetail(scope, {
          ...parts,
          members,
          pendingMembers
        })
      }).pipe((effect) => withProjectWriteLock(projectId, effect))
    )
  })

  const remove = Effect.fn("Projects.remove")(function* () {
    const { orgSlug, slug, userId, projectId } = yield* ProjectScope
    yield* annotateProjectTelemetry(
      "remove",
      orgSlug,
      { slug, userId },
      Effect.gen(function* () {
        yield* projectDocs.removeDir(orgSlug, slug)
        yield* withProjectWriteLock(
          projectId,
          Effect.gen(function* () {
            const affected = yield* db
              .select({ id: invitation.id })
              .from(invitation)
              .innerJoin(
                projectInviteGrant,
                and(
                  eq(projectInviteGrant.invitationId, invitation.id),
                  eq(projectInviteGrant.projectId, projectId)
                )
              )
              .where(
                and(
                  eq(invitation.fromProject, true),
                  eq(invitation.status, "pending")
                )
              )
              .orderBy(asc(invitation.id))
              .for("update", { of: invitation })
              .pipe(Effect.orDie)
            yield* db
              .delete(projectIndex)
              .where(eq(projectIndex.id, projectId))
              .pipe(Effect.orDie)
            yield* Effect.forEach(
              affected,
              ({ id }) => syncProjectInvite(db, id),
              { discard: true }
            )
          })
        )
      })
    )
  })

  return Projects.of({
    list,
    listPaged,
    create,
    get,
    key,
    update,
    updateSetup,
    remove
  })
})

export const layer = Layer.effect(Projects, make)
