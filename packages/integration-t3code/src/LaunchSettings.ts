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
  projectRef,
  type SetT3CodeProjectInput,
  T3CodeError,
  type T3CodeLaunchSettings as LaunchSettingsDto,
  type T3CodeCapabilities,
  type T3CodeEnvironment,
  T3CodeRuntimeMode,
  type T3CodeNotConnected,
  type T3CodeOrgProjects,
  type T3CodeProject,
  type T3CodeProjectRef,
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
import { repositoryMatches, suggestT3Project } from "./suggestion"

type ReachError = T3CodeNotConnected | T3CodeReconnectRequired | T3CodeError

const OptionValue = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])

const Capabilities = Schema.Struct({
  runtimeMode: Schema.optional(Schema.String),
  providers: Schema.Array(
    Schema.Struct({
      providerInstanceId: Schema.String,
      driverKind: Schema.optional(Schema.String),
      displayName: Schema.optional(Schema.String),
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

const EnvironmentLinks = Schema.Struct({
  links: Schema.Array(
    Schema.Struct({
      environmentId: Schema.String,
      label: Schema.optional(Schema.NullOr(Schema.String)),
      status: Schema.String
    })
  )
})
const decodeEnvironmentLinks = Schema.decodeUnknownEffect(EnvironmentLinks)

export type T3CodeAvailable = Readonly<{
  connectedEnvironmentId: string | null
  environments: ReadonlyArray<T3CodeEnvironment>
  t3Projects: ReadonlyArray<T3CodeProject>
}>

const isRuntimeMode = Schema.is(T3CodeRuntimeMode)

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

export const linkRef = (
  link: Pick<
    typeof userT3codeProjectLink.$inferSelect,
    "t3EnvironmentId" | "t3ProjectId" | "t3ProjectTitle"
  >
) =>
  ({
    environmentId: link.t3EnvironmentId,
    id: link.t3ProjectId,
    title: link.t3ProjectTitle
  }) satisfies T3CodeProjectRef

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
      userId: string,
      environmentId?: string
    ) => Effect.Effect<T3CodeCapabilities, ReachError>
    available: (userId: string) => Effect.Effect<T3CodeAvailable, ReachError>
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
    function* (userId: string, environmentId?: string) {
      const content = yield* connections.callTool(
        userId,
        "orchestrator_capabilities",
        environmentId === undefined ? {} : { environmentId }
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

  const projectPage = (
    userId: string,
    environmentId: string,
    cursor: number | undefined
  ) =>
    connections
      .callTool(
        userId,
        "t3_project_list",
        cursor === undefined ? { environmentId } : { environmentId, cursor }
      )
      .pipe(
        Effect.flatMap((content) =>
          decodeProjectPage(content).pipe(
            Effect.mapError(() => unreadable("projects"))
          )
        )
      )

  const projectsOn = Effect.fn("T3CodeLaunchSettings.projectsOn")(function* (
    userId: string,
    environmentId: string
  ) {
    const projects: Array<T3CodeProject> = []
    let cursor: number | undefined = undefined
    for (let page = 0; page < MAX_PROJECT_PAGES; page++) {
      const decoded: ProjectPage = yield* projectPage(
        userId,
        environmentId,
        cursor
      )
      for (const project of decoded.projects) {
        if (project.archivedAt || project.deletedAt) continue
        projects.push({
          environmentId,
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

  const linkedEnvironments = (userId: string) =>
    connections.callTool(userId, "t3_environment_links", {}).pipe(
      Effect.flatMap((content) =>
        decodeEnvironmentLinks(content).pipe(
          Effect.mapError(() => unreadable("environments"))
        )
      ),
      Effect.map(({ links }) =>
        links.map(
          (link) =>
            ({
              id: link.environmentId,
              label: link.label ?? link.environmentId,
              status: link.status === "reachable" ? "linked" : "unreachable"
            }) satisfies T3CodeEnvironment
        )
      ),
      Effect.catchTag("T3CodeError", () =>
        Effect.succeed<ReadonlyArray<T3CodeEnvironment>>([])
      )
    )

  const available = Effect.fn("T3CodeLaunchSettings.available")(function* (
    userId: string
  ) {
    const profile = yield* connections.getProfile(userId)
    const connected: Array<T3CodeEnvironment> =
      profile.environmentId === null
        ? []
        : [
            {
              id: profile.environmentId,
              label: profile.environmentLabel ?? profile.environmentId,
              status: "connected"
            }
          ]
    const linked = yield* linkedEnvironments(userId)
    const listed = yield* Effect.forEach(
      [...connected, ...linked],
      (environment) =>
        environment.status === "unreachable"
          ? Effect.succeed({ environment, projects: [] })
          : projectsOn(userId, environment.id).pipe(
              Effect.map((projects) => ({ environment, projects })),
              Effect.catchTag("T3CodeError", (error) =>
                environment.status === "connected"
                  ? Effect.fail(error)
                  : Effect.succeed({
                      environment: {
                        ...environment,
                        status: "unreachable" as const
                      },
                      projects: []
                    })
              )
            ),
      { concurrency: "unbounded" }
    )
    return {
      connectedEnvironmentId: profile.environmentId,
      environments: listed.map(({ environment }) => environment),
      t3Projects: listed.flatMap(({ projects }) => projects)
    } satisfies T3CodeAvailable
  })

  const orgProjects = Effect.fn("T3CodeLaunchSettings.orgProjects")(function* (
    userId: string,
    organizationId: string,
    projects: ReadonlyArray<Readonly<{ slug: string; name: string }>>
  ) {
    const machines = yield* available(userId)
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
      environments: machines.environments,
      t3Projects: machines.t3Projects,
      projects: projects.map((project) => {
        const id = idOf.get(project.slug)
        const link = links.find((row) => row.projectId === id)
        const own = repositories.filter((repo) => repo.projectId === id)
        const suggested = suggestT3Project(
          own,
          machines.t3Projects,
          machines.connectedEnvironmentId
        )
        return {
          slug: project.slug,
          name: project.name,
          chosen: link === undefined ? null : linkRef(link),
          suggested: suggested === null ? null : projectRef(suggested),
          matches: repositoryMatches(own, machines.t3Projects).map(projectRef)
        }
      })
    } satisfies T3CodeOrgProjects
  })

  const setProject = Effect.fn("T3CodeLaunchSettings.setProject")(function* (
    userId: string,
    projectId: string,
    input: SetT3CodeProjectInput
  ) {
    if (input.project === null) {
      yield* db
        .delete(userT3codeProjectLink)
        .where(
          and(
            eq(userT3codeProjectLink.userId, userId),
            eq(userT3codeProjectLink.projectId, projectId)
          )
        )
        .pipe(Effect.orDie)
      return { project: null }
    }
    const now = yield* DateTime.nowAsDate
    const values = {
      t3EnvironmentId: input.project.environmentId,
      t3ProjectId: input.project.id,
      t3ProjectTitle: input.project.title,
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
    return { project: input.project }
  })

  return T3CodeLaunchSettings.of({
    get,
    update,
    capabilities,
    available,
    orgProjects,
    setProject
  })
})

export const layer = Layer.effect(T3CodeLaunchSettings, make)
