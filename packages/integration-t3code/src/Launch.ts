import { Db } from "@pp/db"
import {
  projectGithubRepository,
  projectIntegrationLink,
  userT3codeProjectLink
} from "@pp/db/schema"
import {
  runtimeModeWithin,
  T3CodeCannotStartThreads,
  T3CodeError,
  T3CodeNotConnected,
  T3CodeProjectNotChosen,
  T3CodeReconnectRequired,
  type T3CodeLaunchSettings as LaunchSettingsDto,
  type T3CodeModelSelection
} from "@pp/shared"
import { and, eq } from "drizzle-orm"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"

import { T3CodeConnections } from "./Connections"
import { T3CodeLaunchSettings } from "./LaunchSettings"
import { suggestT3Project } from "./suggestion"

// Making a worktree comes before the reply, so a start can take a while.
const LAUNCH_TIMEOUT = Duration.seconds(90)

const Launched = Schema.Struct({
  threadId: Schema.String,
  link: Schema.optional(Schema.NullOr(Schema.String))
})
const decodeLaunched = Schema.decodeUnknownEffect(Launched)

export type LaunchInput = Readonly<{
  projectId: string
  clientRequestId: string
  title: string
  message: string
  branch: string
  // The branch a new worktree starts from.
  baseRef: string
  // This start only, in place of the member's settings.
  t3Project?: Readonly<{ id: string; title: string }>
  // Null is T3 Code's default model.
  modelSelection?: T3CodeModelSelection | null
  workspace?: LaunchSettingsDto["workspace"]
}>

export type LaunchedThread = Readonly<{
  threadId: string
  link: string | null
  t3ProjectId: string
  t3ProjectTitle: string
}>

export type LaunchError =
  | T3CodeNotConnected
  | T3CodeReconnectRequired
  | T3CodeError
  | T3CodeProjectNotChosen
  | T3CodeCannotStartThreads

/** The thread's workspace: a new worktree on the ticket's branch, or the checkout. */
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
    /**
     * Starts a thread in the member's T3 Code, in the T3 Code project they
     * picked for this project (or the one its repository matches), with
     * their model and modes. A retry with the same request id gets the same
     * thread.
     */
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

  // The member's pick, else the one T3 Code project whose repository
  // matches one of the project's.
  const t3ProjectFor = Effect.fn("T3CodeLauncher.t3ProjectFor")(function* (
    userId: string,
    projectId: string
  ) {
    const [chosen] = yield* db
      .select({
        id: userT3codeProjectLink.t3ProjectId,
        title: userT3codeProjectLink.t3ProjectTitle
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
    if (chosen !== undefined) return chosen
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
        settings.t3Projects(userId)
      ],
      { concurrency: 2 }
    )
    const suggested = suggestT3Project(repositories, available)
    const match = available.find((project) => project.id === suggested)
    if (match === undefined) return yield* new T3CodeProjectNotChosen()
    return { id: match.id, title: match.title }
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
    const [launchSettings, t3Project, capabilities] = yield* Effect.all(
      [
        settings.get(userId),
        input.t3Project === undefined
          ? t3ProjectFor(userId, input.projectId)
          : Effect.succeed(input.t3Project),
        settings.capabilities(userId)
      ],
      { concurrency: 3 }
    )
    const model =
      input.modelSelection === undefined
        ? launchSettings.modelSelection
        : input.modelSelection
    const workspace = input.workspace ?? launchSettings.workspace
    // Left out, the model and modes are T3 Code's defaults.
    const args: Record<string, Schema.Json> = {
      projectId: t3Project.id,
      title: input.title,
      message: input.message,
      clientRequestId: input.clientRequestId,
      workspaceStrategy: workspaceStrategy(workspace, input)
    }
    if (model !== null) {
      args.modelSelection = {
        instanceId: model.instanceId,
        model: model.model,
        options: { ...model.options }
      }
    }
    // T3 Code refuses a mode broader than the member approved; left out,
    // the thread runs at what they approved.
    const runtimeMode = launchSettings.runtimeMode
    if (
      runtimeMode !== null &&
      runtimeModeWithin(runtimeMode, capabilities.approvedRuntimeMode)
    ) {
      args.runtimeMode = runtimeMode
    }
    const content = yield* connections.callTool(
      userId,
      "t3_thread_launch",
      args,
      { timeout: LAUNCH_TIMEOUT }
    )
    const launched = yield* decodeLaunched(content).pipe(
      Effect.mapError(
        () => new T3CodeError({ reason: "t3code_thread_unreadable" })
      )
    )
    return {
      threadId: launched.threadId,
      link: launched.link ?? null,
      t3ProjectId: t3Project.id,
      t3ProjectTitle: t3Project.title
    } satisfies LaunchedThread
  })

  return T3CodeLauncher.of({ launch })
})

export const layer = Layer.effect(T3CodeLauncher, make)
