import {
  type GitHubError,
  type GitHubTokenExpired,
  type RateLimited,
  type RepoGone,
  TicketBranchEntry,
  ActivityActor
} from "@pp/shared"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Struct from "effect/Struct"

import * as GitHub from "../github/GitHub"
import * as InstallationLimits from "../github/InstallationLimits"
import * as ProjectGithub from "../github/ProjectGithub"
import * as TicketDocs from "../tickets/TicketDocs"
import { type TicketReadError } from "../tickets/ticketPresentation"
import type { TicketProject } from "../tickets/ticketProject"
import { gitAutomationActivity, withGitAutomation } from "./automationMoves"
import * as ProjectGitAutomation from "./ProjectGitAutomation"

export type GitHubReadFailure = RepoGone | RateLimited | GitHubError

export type GitHubReads = Readonly<{
  fetch: (
    branches: ReadonlyArray<string>
  ) => Effect.Effect<GitHub.RawProjectStates, GitHubReadFailure>
  discover: (
    branchQuery: string,
    knownBranches: ReadonlySet<string>,
    reserve?: number
  ) => Effect.Effect<GitHub.RawProjectStates, GitHubReadFailure>
  branchExists: (branch: string) => Effect.Effect<boolean, GitHubReadFailure>
}>

export type TicketGitPatch = Readonly<{
  repo?: string | undefined
  branch?: string | null
  branchAutoLinkDisabled?: boolean
  pr?: number | null
  prState?: TicketDocs.TicketDocument["prState"]
  prDraft?: boolean
  prBase?: string
  lastTransitionedPr?: number | null
  stack?: ReadonlyArray<TicketBranchEntry>
  ignoredBranches?: ReadonlyArray<string>
}>

export class TicketGitIO extends Context.Service<
  TicketGitIO,
  Readonly<{
    write: (
      project: TicketProject,
      existing: TicketDocs.TicketDocument,
      patch: TicketGitPatch
    ) => Effect.Effect<
      TicketDocs.TicketDocument,
      TicketReadError,
      ActivityActor
    >
    installationReads: (
      repository: ProjectGithub.ProjectGithubIntegration
    ) => GitHubReads
    readsFor: (
      repository: ProjectGithub.ProjectGithubIntegration,
      userId: string
    ) => Effect.Effect<GitHubReads>
  }>
>()("@pp/server-core/git/TicketGitIO") {}

const orUser = <A>(
  first: Effect.Effect<A, GitHubReadFailure>,
  second: Effect.Effect<A, GitHubReadFailure | GitHubTokenExpired>
) =>
  first.pipe(
    Effect.catchTag("RateLimited", (limited) =>
      second.pipe(Effect.mapError(() => limited))
    )
  )

const make = Effect.gen(function* () {
  const ticketDocs = yield* TicketDocs.TicketDocs
  const gitAutomation = yield* ProjectGitAutomation.ProjectGitAutomation
  const github = yield* GitHub.GitHub
  const installationLimits = yield* InstallationLimits.InstallationLimits

  const write = Effect.fn("TicketGitIO.write")(function* (
    project: TicketProject,
    existing: TicketDocs.TicketDocument,
    patch: TicketGitPatch
  ) {
    return yield* ticketDocs.update(
      project,
      existing.id,
      (current) =>
        DateTime.nowAsDate.pipe(
          Effect.flatMap((updatedAt) =>
            withGitAutomation(gitAutomation, project.projectId, current, {
              ...(patch.branch !== undefined && patch.branch !== current.branch
                ? Struct.omit(current, ["prBase"])
                : current),
              ...patch,
              updatedAt
            })
          )
        ),
      gitAutomationActivity
    )
  })

  const installationReads = (
    repository: ProjectGithub.ProjectGithubIntegration
  ) =>
    ({
      fetch: (branches) =>
        github.fetchInstallationProjectStates(
          repository.installationId,
          repository.repoOwner,
          repository.repoName,
          branches
        ),
      discover: (branchQuery, knownBranches, reserve) =>
        github.discoverInstallationProjectStates(
          repository.installationId,
          repository.repoOwner,
          repository.repoName,
          branchQuery,
          knownBranches,
          reserve
        ),
      branchExists: (branch) =>
        github.branchExistsInstallation(
          repository.installationId,
          repository.repoOwner,
          repository.repoName,
          branch
        )
    }) satisfies GitHubReads

  const userFirst = (
    repository: ProjectGithub.ProjectGithubIntegration,
    userId: string
  ) => {
    const installation = installationReads(repository)
    return {
      fetch: (branches) =>
        github
          .fetchUserProjectStates(
            repository.repoOwner,
            repository.repoName,
            branches,
            userId
          )
          .pipe(Effect.catch(() => installation.fetch(branches))),
      discover: (branchQuery, knownBranches, reserve) =>
        github
          .discoverUserProjectStates(
            repository.repoOwner,
            repository.repoName,
            branchQuery,
            knownBranches,
            userId
          )
          .pipe(
            Effect.catch(() =>
              installation.discover(branchQuery, knownBranches, reserve)
            )
          ),
      branchExists: (branch) =>
        github
          .branchExistsUser(
            repository.repoOwner,
            repository.repoName,
            branch,
            userId
          )
          .pipe(Effect.catch(() => installation.branchExists(branch)))
    } satisfies GitHubReads
  }

  const installationFirst = (
    repository: ProjectGithub.ProjectGithubIntegration,
    userId: string
  ) => {
    const installation = installationReads(repository)
    const user = userFirst(repository, userId)
    const userFetch = (branches: ReadonlyArray<string>) =>
      github.fetchUserProjectStates(
        repository.repoOwner,
        repository.repoName,
        branches,
        userId
      )
    return {
      fetch: (branches) =>
        orUser(installation.fetch(branches), userFetch(branches)).pipe(
          Effect.flatMap((raw) =>
            raw.refreshStatus === "rate_limited"
              ? userFetch(branches).pipe(Effect.orElseSucceed(() => raw))
              : Effect.succeed(raw)
          )
        ),
      discover: (branchQuery, knownBranches, reserve) =>
        orUser(
          installation.discover(branchQuery, knownBranches, reserve),
          github.discoverUserProjectStates(
            repository.repoOwner,
            repository.repoName,
            branchQuery,
            knownBranches,
            userId
          )
        ),
      branchExists: (branch) =>
        orUser(installation.branchExists(branch), user.branchExists(branch))
    } satisfies GitHubReads
  }

  const readsFor = Effect.fn("TicketGitIO.readsFor")(function* (
    repository: ProjectGithub.ProjectGithubIntegration,
    userId: string
  ) {
    const budget = yield* installationLimits.background([
      repository.installationId
    ])
    return budget.allowed
      ? installationFirst(repository, userId)
      : userFirst(repository, userId)
  })

  return TicketGitIO.of({ write, installationReads, readsFor })
})

export const layer = Layer.effect(TicketGitIO, make)
