import { Db } from "@pp/db"
import {
  projectGithubRepository,
  projectIndex,
  projectIntegrationLink,
  userSettings,
  userT3codeProjectLink
} from "@pp/db/schema"
import {
  DEFAULT_T3CODE_PROMPT_TEMPLATE,
  type SetT3CodeProjectInput,
  T3CodeError,
  type T3CodeLaunchSettings as LaunchSettingsDto,
  type T3CodeCapabilities,
  T3CodeRuntimeMode,
  type T3CodeNotConnected,
  type T3CodeOrgProjects,
  type T3CodeProject,
  type T3CodeReconnectRequired,
  T3CodeTemplateInvalid,
  unknownPromptFields,
  type UpdateT3CodeLaunchSettingsInput
} from "@pp/shared"
import { and, eq, inArray } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"

import { T3CodeConnections } from "./Connections"
import { suggestT3Project } from "./suggestion"

type ReachError = T3CodeNotConnected | T3CodeReconnectRequired | T3CodeError

const OptionValue = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])

const Capabilities = Schema.Struct({
  // The caller's own mode: what the member approved ProjectProject for.
  runtimeMode: Schema.optional(Schema.String),
  providers: Schema.Array(
    Schema.Struct({
      providerInstanceId: Schema.String,
      driverKind: Schema.optional(Schema.String),
      displayName: Schema.optional(Schema.String),
      // Why a provider can't run: disabled, not signed in, …
      constraints: Schema.optional(Schema.Array(Schema.String)),
      runtimeModes: Schema.optional(Schema.Array(Schema.String)),
      models: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          label: Schema.optional(Schema.String),
          favorite: Schema.optional(Schema.Boolean),
          options: Schema.optional(
            Schema.Array(
              Schema.Struct({
                id: Schema.String,
                values: Schema.optional(Schema.Array(OptionValue)),
                default: Schema.optional(Schema.NullOr(OptionValue))
              })
            )
          )
        })
      )
    })
  )
})
const decodeCapabilities = Schema.decodeUnknownEffect(Capabilities)

const ProjectPage = Schema.Struct({
  projects: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      repositoryIdentity: Schema.optional(
        Schema.NullOr(
          Schema.Struct({ canonicalKey: Schema.optional(Schema.String) })
        )
      ),
      workspaceRoot: Schema.optional(Schema.String),
      faviconPath: Schema.optional(Schema.NullOr(Schema.String)),
      archivedAt: Schema.optional(Schema.NullOr(Schema.String)),
      deletedAt: Schema.optional(Schema.NullOr(Schema.String))
    })
  ),
  nextCursor: Schema.optional(Schema.NullOr(Schema.Finite))
})
type ProjectPage = typeof ProjectPage.Type
const decodeProjectPage = Schema.decodeUnknownEffect(ProjectPage)

const MAX_PROJECT_PAGES = 10

const isRuntimeMode = Schema.is(T3CodeRuntimeMode)

/**
 * A favicon path T3 Code reported, relative to the project's folder. T3
 * Code sends some as absolute paths on the member's machine; those inside
 * the project become relative, and any other absolute path is dropped, so
 * a machine's folder layout never leaves it.
 */
export const repositoryPath = (
  workspaceRoot: string | undefined,
  path: string | null
) => {
  if (path === null) return null
  if (!path.startsWith("/")) return path
  if (workspaceRoot === undefined) return null
  const root = workspaceRoot.endsWith("/") ? workspaceRoot : `${workspaceRoot}/`
  return path.startsWith(root) ? path.slice(root.length) : null
}

const unreadable = (what: string) =>
  new T3CodeError({ reason: `t3code_${what}_unreadable` })

export class T3CodeLaunchSettings extends Context.Service<
  T3CodeLaunchSettings,
  Readonly<{
    get: (userId: string) => Effect.Effect<LaunchSettingsDto>
    update: (
      userId: string,
      input: UpdateT3CodeLaunchSettingsInput
    ) => Effect.Effect<LaunchSettingsDto, T3CodeTemplateInvalid>
    capabilities: (
      userId: string
    ) => Effect.Effect<T3CodeCapabilities, ReachError>
    t3Projects: (
      userId: string
    ) => Effect.Effect<ReadonlyArray<T3CodeProject>, ReachError>
    /** The member's choice for each of these projects in one organization. */
    orgProjects: (
      userId: string,
      organizationId: string,
      projects: ReadonlyArray<Readonly<{ slug: string; name: string }>>
    ) => Effect.Effect<T3CodeOrgProjects, ReachError>
    setProject: (
      userId: string,
      projectId: string,
      input: SetT3CodeProjectInput
    ) => Effect.Effect<SetT3CodeProjectInput>
  }>
>()("@pp/integration-t3code/LaunchSettings/T3CodeLaunchSettings") {}

const make = Effect.gen(function* () {
  const db = yield* Db
  const connections = yield* T3CodeConnections

  const get = Effect.fn("T3CodeLaunchSettings.get")(function* (userId: string) {
    const rows = yield* db
      .select({
        promptTemplate: userSettings.t3codePromptTemplate,
        modelSelection: userSettings.t3codeModelSelection,
        runtimeMode: userSettings.t3codeRuntimeMode,
        workspace: userSettings.t3codeWorkspace
      })
      .from(userSettings)
      .where(eq(userSettings.userId, userId))
      .limit(1)
      .pipe(Effect.orDie)
    const row = rows[0]
    return {
      promptTemplate: row?.promptTemplate ?? null,
      defaultPromptTemplate: DEFAULT_T3CODE_PROMPT_TEMPLATE,
      modelSelection: row?.modelSelection ?? null,
      runtimeMode: row?.runtimeMode ?? null,
      workspace: row?.workspace ?? "worktree"
    } satisfies LaunchSettingsDto
  })

  const update = Effect.fn("T3CodeLaunchSettings.update")(function* (
    userId: string,
    input: UpdateT3CodeLaunchSettingsInput
  ) {
    const template = input.promptTemplate?.trim() ?? ""
    const unknown = unknownPromptFields(template)
    if (unknown.length > 0) {
      return yield* new T3CodeTemplateInvalid({ placeholders: unknown })
    }
    // An empty template, or the default itself, follows the default as it
    // changes.
    const promptTemplate =
      template === "" || template === DEFAULT_T3CODE_PROMPT_TEMPLATE
        ? null
        : template
    const now = yield* DateTime.nowAsDate
    const values = {
      t3codePromptTemplate: promptTemplate,
      t3codeModelSelection: input.modelSelection,
      t3codeRuntimeMode: input.runtimeMode,
      t3codeWorkspace: input.workspace,
      updatedAt: now
    }
    yield* db
      .insert(userSettings)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: userSettings.userId, set: values })
      .pipe(Effect.orDie)
    return yield* get(userId)
  })

  const capabilities = Effect.fn("T3CodeLaunchSettings.capabilities")(
    function* (userId: string) {
      const content = yield* connections.callTool(
        userId,
        "orchestrator_capabilities",
        {}
      )
      const decoded = yield* decodeCapabilities(content).pipe(
        Effect.mapError(() => unreadable("capabilities"))
      )
      return {
        approvedRuntimeMode:
          decoded.runtimeMode !== undefined &&
          isRuntimeMode(decoded.runtimeMode)
            ? decoded.runtimeMode
            : null,
        // Only providers that can run now: T3 Code lists disabled and
        // signed-out ones too, with the reason in `constraints`.
        providers: decoded.providers
          .filter(
            (provider) =>
              (provider.constraints ?? []).length === 0 &&
              provider.models.length > 0
          )
          .map((provider) => ({
            instanceId: provider.providerInstanceId,
            driverKind: provider.driverKind ?? null,
            name: provider.displayName ?? provider.providerInstanceId,
            runtimeModes:
              provider.runtimeModes === undefined
                ? null
                : provider.runtimeModes.filter(isRuntimeMode),
            models: provider.models.map((model) => ({
              id: model.id,
              label: model.label ?? null,
              favorite: model.favorite ?? false,
              options: (model.options ?? []).map((option) => ({
                id: option.id,
                values: (option.values ?? []).map(String),
                default:
                  option.default === undefined || option.default === null
                    ? null
                    : String(option.default)
              }))
            }))
          }))
      }
    }
  )

  const projectPage = (userId: string, cursor: number | undefined) =>
    connections
      .callTool(
        userId,
        "t3_project_list",
        cursor === undefined ? {} : { cursor }
      )
      .pipe(
        Effect.flatMap((content) =>
          decodeProjectPage(content).pipe(
            Effect.mapError(() => unreadable("projects"))
          )
        )
      )

  const t3Projects = Effect.fn("T3CodeLaunchSettings.t3Projects")(function* (
    userId: string
  ) {
    const projects: Array<T3CodeProject> = []
    let cursor: number | undefined = undefined
    for (let page = 0; page < MAX_PROJECT_PAGES; page++) {
      const decoded: ProjectPage = yield* projectPage(userId, cursor)
      for (const project of decoded.projects) {
        if (project.archivedAt || project.deletedAt) continue
        projects.push({
          id: project.id,
          title: project.title,
          repository: project.repositoryIdentity?.canonicalKey ?? null,
          faviconPath: repositoryPath(
            project.workspaceRoot,
            project.faviconPath ?? null
          )
        })
      }
      if (decoded.nextCursor === undefined || decoded.nextCursor === null) {
        break
      }
      cursor = decoded.nextCursor
    }
    return projects
  })

  const orgProjects = Effect.fn("T3CodeLaunchSettings.orgProjects")(function* (
    userId: string,
    organizationId: string,
    projects: ReadonlyArray<Readonly<{ slug: string; name: string }>>
  ) {
    const available = yield* t3Projects(userId)
    const slugs = projects.map((project) => project.slug)
    const ids =
      slugs.length === 0
        ? []
        : yield* db
            .select({ id: projectIndex.id, slug: projectIndex.slug })
            .from(projectIndex)
            .where(
              and(
                eq(projectIndex.organizationId, organizationId),
                inArray(projectIndex.slug, slugs)
              )
            )
            .pipe(Effect.orDie)
    const projectIds = ids.map((row) => row.id)
    const [repositories, links] =
      projectIds.length === 0
        ? [[], []]
        : yield* Effect.all([
            db
              .select({
                projectId: projectIntegrationLink.projectId,
                owner: projectGithubRepository.repoOwner,
                name: projectGithubRepository.repoName
              })
              .from(projectIntegrationLink)
              .innerJoin(
                projectGithubRepository,
                eq(
                  projectGithubRepository.projectIntegrationLinkId,
                  projectIntegrationLink.id
                )
              )
              .where(
                and(
                  inArray(projectIntegrationLink.projectId, projectIds),
                  eq(projectIntegrationLink.status, "active"),
                  eq(projectGithubRepository.status, "active")
                )
              )
              .pipe(Effect.orDie),
            db
              .select()
              .from(userT3codeProjectLink)
              .where(
                and(
                  eq(userT3codeProjectLink.userId, userId),
                  inArray(userT3codeProjectLink.projectId, projectIds)
                )
              )
              .pipe(Effect.orDie)
          ])
    const idOf = new Map(ids.map((row) => [row.slug, row.id]))
    return {
      t3Projects: available,
      projects: projects.map((project) => {
        const id = idOf.get(project.slug)
        const link = links.find((row) => row.projectId === id)
        return {
          slug: project.slug,
          name: project.name,
          t3ProjectId: link?.t3ProjectId ?? null,
          t3ProjectTitle: link?.t3ProjectTitle ?? null,
          suggestedT3ProjectId: suggestT3Project(
            repositories.filter((repo) => repo.projectId === id),
            available
          )
        }
      })
    } satisfies T3CodeOrgProjects
  })

  const setProject = Effect.fn("T3CodeLaunchSettings.setProject")(function* (
    userId: string,
    projectId: string,
    input: SetT3CodeProjectInput
  ) {
    if (input.t3ProjectId === null) {
      yield* db
        .delete(userT3codeProjectLink)
        .where(
          and(
            eq(userT3codeProjectLink.userId, userId),
            eq(userT3codeProjectLink.projectId, projectId)
          )
        )
        .pipe(Effect.orDie)
      return { t3ProjectId: null, t3ProjectTitle: null }
    }
    const now = yield* DateTime.nowAsDate
    const values = {
      t3ProjectId: input.t3ProjectId,
      t3ProjectTitle: input.t3ProjectTitle ?? input.t3ProjectId,
      updatedAt: now
    }
    yield* db
      .insert(userT3codeProjectLink)
      .values({ userId, projectId, ...values })
      .onConflictDoUpdate({
        target: [userT3codeProjectLink.userId, userT3codeProjectLink.projectId],
        set: values
      })
      .pipe(Effect.orDie)
    return {
      t3ProjectId: values.t3ProjectId,
      t3ProjectTitle: values.t3ProjectTitle
    }
  })

  return T3CodeLaunchSettings.of({
    get,
    update,
    capabilities,
    t3Projects,
    orgProjects,
    setProject
  })
})

export const layer = Layer.effect(T3CodeLaunchSettings, make)
