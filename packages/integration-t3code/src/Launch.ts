import { Db } from "@pp/db"
import {
  projectGithubRepository,
  projectIntegrationLink,
  userT3codeProjectLink
} from "@pp/db/schema"
import {
  offersModel,
  projectRef,
  runtimeModeWithin,
  T3CodeCannotStartThreads,
  T3CodeError,
  T3CodeModelRequired,
  T3CodeNotConnected,
  T3CodeProjectNotChosen,
  T3CodeReconnectRequired,
  type T3CodeLaunchSettings as LaunchSettingsDto,
  type T3CodeModelSelection,
  type T3CodeProjectRef
} from "@pp/shared"
import { and, eq } from "drizzle-orm"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"

import { T3CodeConnections } from "./Connections"
import { linkRef, T3CodeLaunchSettings } from "./LaunchSettings"
import { suggestT3Project } from "./suggestion"

const LAUNCH_TIMEOUT = Duration.seconds(90)

const Launched = Schema.Struct({
  threadId: Schema.String,
  link: Schema.optional(Schema.NullOr(Schema.String))
})
const decodeLaunched = Schema.decodeUnknownEffect(Launched)

const needsModel = (error: T3CodeError) =>
  error.reason === "t3code_tool_failed" &&
  error.detail?.includes("no default model") === true

export type LaunchInput = Readonly<{
  projectId: string
  clientRequestId: string
  title: string
  message: string
  branch: string
  baseRef: string
  t3Project?: T3CodeProjectRef
  modelSelection?: T3CodeModelSelection | null
  workspace?: LaunchSettingsDto["workspace"]
}>

export type LaunchedThread = Readonly<{
  threadId: string
  link: string | null
  t3Project: T3CodeProjectRef
  modelSelection: T3CodeModelSelection | null
}>

export type LaunchError =
  | T3CodeNotConnected
  | T3CodeReconnectRequired
  | T3CodeError
  | T3CodeProjectNotChosen
  | T3CodeCannotStartThreads
  | T3CodeModelRequired

export const workspaceStrategy = (
  workspace: LaunchSettingsDto["workspace"],
  input: Pick<LaunchInput, "branch" | "baseRef">
) => {
  const strategy: Schema.JsonObject =
    workspace === "worktree"
      ? {
          type: "worktree",
          baseRef: input.baseRef,
          branch: input.branch,
          startFromOrigin: true
        }
      : { type: "root" }
  return strategy
}

export class T3CodeLauncher extends Context.Service<
  T3CodeLauncher,
  Readonly<{
    launch: (
      userId: string,
      input: LaunchInput
    ) => Effect.Effect<LaunchedThread, LaunchError>
  }>
>()("@pp/integration-t3code/Launch/T3CodeLauncher") {}

const make = Effect.gen(function* () {
  const db = yield* Db
  const connections = yield* T3CodeConnections
  const settings = yield* T3CodeLaunchSettings

  const t3ProjectFor = Effect.fn("T3CodeLauncher.t3ProjectFor")(function* (
    userId: string,
    projectId: string
  ) {
    const [chosen] = yield* db
      .select({
        t3EnvironmentId: userT3codeProjectLink.t3EnvironmentId,
        t3ProjectId: userT3codeProjectLink.t3ProjectId,
        t3ProjectTitle: userT3codeProjectLink.t3ProjectTitle
      })
      .from(userT3codeProjectLink)
      .where(
        and(
          eq(userT3codeProjectLink.userId, userId),
          eq(userT3codeProjectLink.projectId, projectId)
        )
      )
      .limit(1)
      .pipe(Effect.orDie)
    if (chosen !== undefined) return linkRef(chosen)
    const [repositories, available] = yield* Effect.all(
      [
        db
          .select({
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
              eq(projectIntegrationLink.projectId, projectId),
              eq(projectIntegrationLink.status, "active"),
              eq(projectGithubRepository.status, "active")
            )
          )
          .pipe(Effect.orDie),
        settings.available(userId)
      ],
      { concurrency: 2 }
    )
    const suggested = suggestT3Project(
      repositories,
      available.t3Projects,
      available.connectedEnvironmentId
    )
    if (suggested === null) return yield* new T3CodeProjectNotChosen()
    return projectRef(suggested)
  })

  const launch = Effect.fn("T3CodeLauncher.launch")(function* (
    userId: string,
    input: LaunchInput
  ) {
    const profile = yield* connections.getProfile(userId)
    if (!profile.connected) return yield* new T3CodeNotConnected()
    if (profile.reconnectReason !== null) {
      return yield* new T3CodeReconnectRequired({
        reason: profile.reconnectReason
      })
    }
    if (!profile.canStartThreads) return yield* new T3CodeCannotStartThreads()
    const [launchSettings, t3Project] = yield* Effect.all(
      [
        settings.get(userId),
        input.t3Project === undefined
          ? t3ProjectFor(userId, input.projectId)
          : Effect.succeed(input.t3Project)
      ],
      { concurrency: 2 }
    )
    const capabilities = yield* settings.capabilities(
      userId,
      t3Project.environmentId
    )
    const wanted =
      input.modelSelection === undefined
        ? launchSettings.modelSelection
        : input.modelSelection
    const model =
      wanted !== null && offersModel(capabilities, wanted) ? wanted : null
    const workspace = input.workspace ?? launchSettings.workspace
    const baseArgs = {
      environmentId: t3Project.environmentId,
      projectId: t3Project.id,
      title: input.title,
      message: input.message,
      clientRequestId: input.clientRequestId,
      workspaceStrategy: workspaceStrategy(workspace, input)
    }
    const modelArgs =
      model === null
        ? baseArgs
        : {
            ...baseArgs,
            modelSelection: {
              instanceId: model.instanceId,
              model: model.model,
              options: { ...model.options }
            }
          }
    const runtimeMode = launchSettings.runtimeMode
    const args =
      runtimeMode !== null &&
      runtimeModeWithin(runtimeMode, capabilities.approvedRuntimeMode)
        ? { ...modelArgs, runtimeMode }
        : modelArgs
    const content = yield* connections
      .callTool(userId, "t3_thread_launch", args, { timeout: LAUNCH_TIMEOUT })
      .pipe(
        Effect.catchTag("T3CodeError", (error) =>
          Effect.fail(
            model === null && needsModel(error)
              ? new T3CodeModelRequired()
              : error
          )
        )
      )
    const launched = yield* decodeLaunched(content).pipe(
      Effect.mapError(
        () => new T3CodeError({ reason: "t3code_thread_unreadable" })
      )
    )
    return {
      threadId: launched.threadId,
      link: launched.link ?? null,
      t3Project,
      modelSelection: model
    } satisfies LaunchedThread
  })

  return T3CodeLauncher.of({ launch })
})

export const layer = Layer.effect(T3CodeLauncher, make)
