import {
  type AttachBranchInput,
  BranchNotFound,
  type CreateBranchInput,
  type GitHubError,
  type GitHubScopeInsufficient,
  type GitHubTokenExpired,
  GitStatesResponse,
  type OpenPrInput,
  ProjectScope,
  type RateLimited,
  type RepoGone,
  type TransitionRecord,
  TicketBranchEntry,
  TicketId,
  resolveTicketId,
  ActivityActor,
  type BranchExists,
  type BranchProtected,
  type NotFound,
  type OpenPrResult,
  type TicketDetail,
  BranchLinkConflict,
  GitHubConnectionConflict
} from "@pp/shared"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as FiberMap from "effect/FiberMap"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Struct from "effect/Struct"

import * as GitHub from "../github/GitHub"
import * as InstallationLimits from "../github/InstallationLimits"
import * as ProjectGithub from "../github/ProjectGithub"
import * as PullRequestSnapshots from "../github/PullRequestSnapshots"
import type * as Markdown from "../markdown/Markdown"
import * as TicketDocs from "../tickets/TicketDocs"
import * as TicketDocumentLock from "../tickets/ticketDocumentLock"
import * as TicketIndex from "../tickets/TicketIndex"
import {
  pendingGitState,
  type TicketReadError
} from "../tickets/ticketPresentation"
import type { TicketProject } from "../tickets/ticketProject"
import * as TicketView from "../tickets/TicketView"
import {
  gitAutomationActivity,
  moveForDeletedBranch,
  withGitAutomation
} from "./automationMoves"
import * as GitSyncSchedule from "./GitSyncSchedule"
import type { SyncStatus } from "./GitSyncSchedule"
import * as GitTicketSchedule from "./GitTicketSchedule"
import * as ProjectGitAutomation from "./ProjectGitAutomation"
import { stackLayerFor, ticketBranches } from "./stack"
import { stackLayerStates } from "./stackLayerStates"
import {
  planAutomaticBranchLinks,
  planClosingBranchLinks,
  planAutomaticStacks,
  planStackPullRequests,
  planTicketGitStates
} from "./statePlanner"
import { snapshotBranches, snapshotsOf, storedGitState } from "./storedGitState"
import { SYNC_PRIORITY, type TicketLoad } from "./syncSchedule"
import * as TicketBranchIndex from "./TicketBranchIndex"

const makeTicketId = Schema.decodeUnknownSync(TicketId)

type GitHubFailure =
  | GitHubTokenExpired
  | GitHubScopeInsufficient
  | RepoGone
  | RateLimited
  | GitHubError

const snapshotKey = (repositoryId: string, number: number) =>
  `${repositoryId}#${number}`

const pullRequestNumbers = (ticket: StackedTicketEntry) =>
  [ticket.pr, ...ticket.stack.map((layer) => layer.pr)].filter(
    (pr): pr is number => pr !== null && pr !== undefined
  )

const awaitingGitHub = (
  state: "open" | "closed" | "merged" | null | undefined,
  landed: boolean
) => state === "open" || (state === "merged" && !landed)

const settled = (ticket: StackedTicketEntry, snapshotMerged: boolean) =>
  snapshotMerged &&
  ticket.prState === "merged" &&
  ticket.lastTransitionedPr === ticket.pr &&
  ticket.stack.every(
    (layer) => layer.prState === "merged" && layer.landed === true
  )

const ticketLoad = (ticket: StackedTicketEntry) => {
  if (ticket.archivedAt !== null || ticket.branch === null) return "settled"
  if (settled(ticket, ticket.prState === "merged")) return "settled"
  if (
    (ticket.pr !== null &&
      awaitingGitHub(
        ticket.prState,
        ticket.lastTransitionedPr === ticket.pr
      )) ||
    ticket.stack.some(
      (layer) =>
        layer.pr !== undefined &&
        awaitingGitHub(layer.prState ?? "open", layer.landed === true)
    )
  ) {
    return "open_pull_request"
  }
  return (
    ticket.branchDeletedAt === null ? "branch" : "settled"
  ) satisfies TicketLoad
}

type StackedTicketEntry = TicketIndex.TicketGitEntry &
  Readonly<{
    stack: ReadonlyArray<TicketBranchEntry>
  }>

const everyTicket = () => true

const hasGit = (ticket: StackedTicketEntry) =>
  ticket.branch !== null || ticket.stack.length > 0

const onlyTicket = (ticketId: string) => (ticket: StackedTicketEntry) =>
  ticket.id === ticketId

const sameStack = Schema.toEquivalence(Schema.Array(TicketBranchEntry))

type GitHubReadFailure = RepoGone | RateLimited | GitHubError

type GitHubReads = Readonly<{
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

type RepositoryRefresh = Readonly<{
  ok: boolean
  written: ReadonlyMap<string, TicketDocs.TicketDocument>
  deleted: ReadonlySet<string>
  resurrected: ReadonlySet<string>
  response: GitStatesResponse
}>

type TicketBranches = Readonly<{
  id: string
  branch: string | null
  stack: ReadonlyArray<TicketBranchEntry>
}>

const stacksOf = (
  tickets: Iterable<TicketBranches>,
  github: ProjectGithub.ProjectGithubIntegration | null,
  raw?: GitHub.RawProjectStates
) =>
  Object.fromEntries(
    [...tickets].flatMap((ticket) =>
      ticket.stack.length === 0
        ? []
        : [
            [
              ticket.id,
              stackLayerStates(ticket.branch, ticket.stack, github, raw)
            ]
          ]
    )
  )

const refreshRank = { fresh: 0, stale: 1, rate_limited: 2 } as const

const mergeGitStates = (results: ReadonlyArray<GitStatesResponse>) => {
  const states: Record<string, GitStatesResponse["states"][string]> = {}
  for (const result of results) {
    for (const [ticketId, state] of Object.entries(result.states)) {
      const existing = states[ticketId]
      if (existing === undefined || existing.tag === "no_branch") {
        states[ticketId] = state
      }
    }
  }
  const refreshStatuses = results.flatMap((result) =>
    result.refreshStatus === undefined ? [] : [result.refreshStatus]
  )
  const retryAts = results.flatMap((result) =>
    result.retryAt === undefined ? [] : [result.retryAt]
  )
  const merged: GitStatesResponse = {
    states,
    stacks: Object.assign({}, ...results.map((result) => result.stacks ?? {})),
    transitioned: results.flatMap((result) => result.transitioned),
    changedTicketIds: [
      ...new Set(results.flatMap((result) => result.changedTicketIds ?? []))
    ],
    tokenStatus:
      results.find((result) => result.tokenStatus !== "ok")?.tokenStatus ??
      "ok",
    repoStatus: results.some((result) => result.repoStatus === "ok")
      ? "ok"
      : (results[0]?.repoStatus ?? "not_connected")
  }
  const [firstRefresh, ...otherRefreshes] = refreshStatuses
  return Object.assign(
    merged,
    firstRefresh === undefined
      ? null
      : {
          refreshStatus: otherRefreshes.reduce(
            (worst, status) =>
              refreshRank[status] > refreshRank[worst] ? status : worst,
            firstRefresh
          )
        },
    retryAts.length === 0 ? null : { retryAt: Math.max(...retryAts) }
  )
}

const mergeBasesAwaitingLanding = (ticket: StackedTicketEntry) => [
  ...(ticket.prState === "merged" &&
  ticket.prBase !== null &&
  ticket.lastTransitionedPr !== ticket.pr
    ? [ticket.prBase]
    : []),
  ...ticket.stack.flatMap((layer) =>
    layer.prState === "merged" &&
    layer.landed !== true &&
    layer.base !== undefined
      ? [layer.base]
      : []
  )
]

const withoutIgnored = (
  ticket: Pick<TicketDocs.TicketDocument, "ignoredBranches">,
  branch: string
) => (ticket.ignoredBranches ?? []).filter((ignored) => ignored !== branch)

export class TicketGit extends Context.Service<
  TicketGit,
  Readonly<{
    createBranch: (
      id: string,
      input: CreateBranchInput
    ) => Effect.Effect<
      TicketDetail,
      | TicketReadError
      | BranchLinkConflict
      | GitHubConnectionConflict
      | BranchExists
      | BranchProtected
      | GitHubFailure,
      ProjectScope | ActivityActor
    >
    attachBranch: (
      id: string,
      input: AttachBranchInput
    ) => Effect.Effect<
      TicketDetail,
      | TicketReadError
      | BranchLinkConflict
      | GitHubConnectionConflict
      | BranchNotFound
      | GitHubFailure,
      ProjectScope | ActivityActor
    >
    openPr: (
      id: string,
      input: OpenPrInput
    ) => Effect.Effect<
      OpenPrResult,
      | TicketReadError
      | BranchLinkConflict
      | GitHubConnectionConflict
      | BranchProtected
      | GitHubFailure,
      ProjectScope | ActivityActor
    >
    clearBranch: (
      id: string
    ) => Effect.Effect<
      TicketDetail,
      TicketReadError,
      ProjectScope | ActivityActor
    >
    stackBranch: (
      id: string,
      input: AttachBranchInput
    ) => Effect.Effect<
      TicketDetail,
      | TicketReadError
      | BranchLinkConflict
      | GitHubConnectionConflict
      | BranchNotFound
      | GitHubFailure,
      ProjectScope | ActivityActor
    >
    unstackBranch: (
      id: string,
      input: AttachBranchInput
    ) => Effect.Effect<
      TicketDetail,
      TicketReadError | BranchLinkConflict | GitHubConnectionConflict,
      ProjectScope | ActivityActor
    >
    getGitState: (
      ticketId: string | undefined,
      options: Readonly<{ sync: boolean }>
    ) => Effect.Effect<
      GitStatesResponse,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    listGitStates: () => Effect.Effect<
      GitStatesResponse,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    syncGitStates: () => Effect.Effect<
      GitStatesResponse,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    refreshDue: (
      ticketIds: ReadonlyArray<string>
    ) => Effect.Effect<void, NotFound | Markdown.MarkdownError, ProjectScope>
    discoverDue: () => Effect.Effect<
      void,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
  }>
>()("@pp/server-core/git/TicketGit") {}

const make = Effect.gen(function* () {
  const ticketDocs = yield* TicketDocs.TicketDocs
  const { withTicketDocumentLock, withRepositoryBranchLock } =
    yield* TicketDocumentLock.TicketDocumentLock
  const projectGithubLinks = yield* ProjectGithub.ProjectGithub
  const gitAutomation = yield* ProjectGitAutomation.ProjectGitAutomation
  const ticketIndex = yield* TicketIndex.TicketIndex
  const ticketBranchIndex = yield* TicketBranchIndex.TicketBranchIndex
  const github = yield* GitHub.GitHub
  const pullRequestSnapshots = yield* PullRequestSnapshots.PullRequestSnapshots
  const { gitView, detailOf, readTicket } = yield* TicketView.TicketView
  const syncs = yield* FiberMap.make<
    string,
    GitStatesResponse,
    NotFound | Markdown.MarkdownError
  >()
  const syncSchedule = yield* GitSyncSchedule.GitSyncSchedule
  const ticketSchedule = yield* GitTicketSchedule.GitTicketSchedule
  const installationLimits = yield* InstallationLimits.InstallationLimits

  const writeGitFields = (
    project: TicketProject,
    existing: TicketDocs.TicketDocument,
    patch: {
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
    }
  ) =>
    ticketDocs.update(
      project.orgSlug,
      project.slug,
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
      (next) => ticketIndex.upsertTicket(project, next),
      gitAutomationActivity
    )

  const repositoryFor = Effect.fn("TicketGit.repositoryFor")(function* (
    ticket: Pick<TicketDocs.TicketDocument, "repo" | "branch">,
    requested?: string
  ) {
    const integrations = yield* projectGithubLinks.integrations()
    const current =
      ticket.branch === null
        ? null
        : ProjectGithub.integrationForRepo(integrations, ticket.repo)
    const repository =
      requested === undefined
        ? ticket.branch === null
          ? ProjectGithub.integrationForRepo(integrations, null)
          : current
        : ProjectGithub.integrationForRepo(integrations, requested)
    if (!repository) {
      return yield* new GitHubConnectionConflict({ kind: "no_connection" })
    }
    return { repository, moved: current?.repoId !== repository.repoId }
  })

  const ticketRepository = Effect.fn("TicketGit.ticketRepository")(function* (
    ticket: Pick<TicketDocs.TicketDocument, "repo">
  ) {
    const repository = ProjectGithub.integrationForRepo(
      yield* projectGithubLinks.integrations(),
      ticket.repo
    )
    if (!repository) {
      return yield* new GitHubConnectionConflict({ kind: "no_connection" })
    }
    return repository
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
    const orUser = <A>(
      first: Effect.Effect<A, GitHubReadFailure>,
      second: Effect.Effect<A, GitHubReadFailure | GitHubTokenExpired>
    ) =>
      first.pipe(
        Effect.catchTag("RateLimited", (limited) =>
          second.pipe(Effect.mapError(() => limited))
        )
      )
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

  const readsFor = Effect.fn("TicketGit.readsFor")(function* (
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

  const createBranch = Effect.fn("TicketGit.createBranch")(function* (
    id: string,
    input: CreateBranchInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug, userId } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const ticket = yield* readTicket(scope, id)
        const { repository: projectGithub, moved } = yield* repositoryFor(
          ticket,
          input.repoId
        )
        const baseBranch = input.baseBranch ?? projectGithub.defaultBaseBranch

        yield* github.createBranchAsUser(
          projectGithub.repoOwner,
          projectGithub.repoName,
          input.name,
          baseBranch,
          userId
        )

        const next = yield* withRepositoryBranchLock(
          projectGithub.repoId,
          writeGitFields(scope, ticket, {
            repo: projectGithub.repoId,
            branch: input.name,
            branchAutoLinkDisabled: false,
            pr: null,
            prState: null,
            prDraft: false,
            lastTransitionedPr: null,
            stack: moved ? [] : ticket.stack,
            ignoredBranches: withoutIgnored(ticket, input.name)
          })
        )
        return yield* detailOf(next, yield* gitView)
      })
    )
  })

  const attachBranch = Effect.fn("TicketGit.attachBranch")(function* (
    id: string,
    input: AttachBranchInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const ticket = yield* readTicket(scope, id)
        const { repository: projectGithub, moved } = yield* repositoryFor(
          ticket,
          input.repoId
        )
        if (
          !moved &&
          (ticket.stack ?? []).some((layer) => layer.branch === input.name)
        ) {
          return yield* new BranchLinkConflict({ kind: "already_on_ticket" })
        }

        const reads = yield* readsFor(projectGithub, scope.userId)
        const exists = yield* reads.branchExists(input.name)
        if (!exists) {
          return yield* new BranchNotFound({ name: input.name })
        }

        const next = yield* withRepositoryBranchLock(
          projectGithub.repoId,
          Effect.gen(function* () {
            if (
              (moved || ticket.branch !== input.name) &&
              (yield* ticketBranchIndex.isRepositoryBranchAttached(
                projectGithub.repoId,
                input.name,
                true
              ))
            ) {
              return yield* new BranchLinkConflict({ kind: "on_other_ticket" })
            }
            return yield* writeGitFields(scope, ticket, {
              repo: projectGithub.repoId,
              branch: input.name,
              branchAutoLinkDisabled: false,
              pr: null,
              prState: null,
              prDraft: false,
              lastTransitionedPr: null,
              prBase: undefined,
              stack: moved ? [] : ticket.stack,
              ignoredBranches: withoutIgnored(ticket, input.name)
            })
          })
        )
        return yield* detailOf(next, yield* gitView)
      })
    )
  })

  const openPr = Effect.fn("TicketGit.openPr")(function* (
    id: string,
    input: OpenPrInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug, userId } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const ticket = yield* readTicket(scope, id)
        const projectGithub = yield* ticketRepository(ticket)
        if (!ticket.branch) {
          return yield* new BranchLinkConflict({ kind: "no_branch" })
        }

        const base = projectGithub.defaultBaseBranch
        const result = yield* github.openPullRequestAsUser(
          projectGithub.repoOwner,
          projectGithub.repoName,
          {
            head: ticket.branch,
            base,
            title: input.title ?? ticket.title,
            body:
              input.body ??
              `Resolves ticket ${ticket.id}: ${ticket.title}\n\n` +
                `_Tracked in ProjectProject._`,
            draft: input.draft ?? false
          },
          userId
        )

        yield* writeGitFields(scope, ticket, {
          pr: result.number,
          prState: "open",
          prDraft: input.draft ?? false,
          prBase: base,
          lastTransitionedPr: null
        })
        return result
      })
    )
  })

  const clearBranch = Effect.fn("TicketGit.clearBranch")(function* (
    id: string
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const ticket = yield* readTicket(scope, id)
        const removed = [
          ...(ticket.branch === null ? [] : [ticket.branch]),
          ...(ticket.stack ?? []).map((layer) => layer.branch)
        ]
        const next = yield* writeGitFields(scope, ticket, {
          repo: undefined,
          branch: null,
          branchAutoLinkDisabled: true,
          pr: null,
          prState: null,
          prDraft: false,
          lastTransitionedPr: null,
          stack: [],
          ignoredBranches: [
            ...new Set([...(ticket.ignoredBranches ?? []), ...removed])
          ]
        })
        return yield* detailOf(next, yield* gitView)
      })
    )
  })

  const stackBranch = Effect.fn("TicketGit.stackBranch")(function* (
    id: string,
    input: AttachBranchInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const ticket = yield* readTicket(scope, id)
        const projectGithub = yield* ticketRepository(ticket)
        if (!ticket.branch) {
          return yield* new BranchLinkConflict({ kind: "no_branch" })
        }
        if (ticketBranches(ticket).has(input.name)) {
          return yield* new BranchLinkConflict({ kind: "already_on_ticket" })
        }
        const reads = yield* readsFor(projectGithub, scope.userId)
        const exists = yield* reads.branchExists(input.name)
        if (!exists) {
          return yield* new BranchNotFound({ name: input.name })
        }
        const snapshot = yield* reads.fetch([input.name])
        const pr = snapshot.prByBranch.get(input.name)
        const layer: TicketBranchEntry =
          pr === undefined
            ? { branch: input.name }
            : stackLayerFor({
                branch: input.name,
                base: pr.baseRefName,
                number: pr.number,
                state: pr.state,
                draft: pr.draft,
                landed: pr.baseRefName === projectGithub.defaultBaseBranch
              })
        const next = yield* withRepositoryBranchLock(
          projectGithub.repoId,
          Effect.gen(function* () {
            if (
              yield* ticketBranchIndex.isRepositoryBranchAttached(
                projectGithub.repoId,
                input.name
              )
            ) {
              return yield* new BranchLinkConflict({ kind: "on_other_ticket" })
            }
            return yield* writeGitFields(scope, ticket, {
              stack: [...(ticket.stack ?? []), layer],
              ignoredBranches: withoutIgnored(ticket, input.name)
            })
          })
        )
        return yield* detailOf(next, yield* gitView)
      })
    )
  })

  const unstackBranch = Effect.fn("TicketGit.unstackBranch")(function* (
    id: string,
    input: AttachBranchInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const ticket = yield* readTicket(scope, id)
        const stack = ticket.stack ?? []
        if (!stack.some((layer) => layer.branch === input.name)) {
          return yield* new BranchLinkConflict({ kind: "not_stacked" })
        }
        const next = yield* writeGitFields(scope, ticket, {
          stack: stack.filter((layer) => layer.branch !== input.name),
          ignoredBranches: [...(ticket.ignoredBranches ?? []), input.name]
        })
        return yield* detailOf(next, yield* gitView)
      })
    )
  })

  const withMergeBaseChain = Effect.fn("TicketGit.withMergeBaseChain")(
    function* (
      projectGithub: ProjectGithub.ProjectGithubIntegration,
      raw: GitHub.RawProjectStates,
      requested: ReadonlyArray<string>,
      mergeBases: ReadonlyArray<string>,
      reads: GitHubReads
    ) {
      const fetched = new Set(requested)
      const existingBranches = new Set(raw.existingBranches)
      const prByBranch = new Map(raw.prByBranch)
      const mergedPrsByBranch = new Map(raw.mergedPrsByBranch)
      let frontier = mergeBases
      while (frontier.length > 0) {
        const next = [
          ...new Set(
            frontier.flatMap((branch) => {
              const selected = prByBranch.get(branch)
              const candidates = [
                ...(mergedPrsByBranch.get(branch) ?? []),
                ...(selected === undefined ? [] : [selected])
              ]
              return candidates.flatMap((pr) =>
                pr.state === "merged" &&
                pr.baseRefName !== projectGithub.defaultBaseBranch &&
                !fetched.has(pr.baseRefName)
                  ? [pr.baseRefName]
                  : []
              )
            })
          )
        ]
        if (next.length === 0) break
        const more = yield* reads.fetch(next)
        for (const branch of next) fetched.add(branch)
        for (const branch of more.existingBranches) existingBranches.add(branch)
        for (const [branch, pr] of more.prByBranch) {
          if (!prByBranch.has(branch)) prByBranch.set(branch, pr)
        }
        for (const [branch, history] of more.mergedPrsByBranch) {
          const combined = new Map(
            [...(mergedPrsByBranch.get(branch) ?? []), ...history].map((pr) => [
              pr.number,
              pr
            ])
          )
          mergedPrsByBranch.set(branch, [...combined.values()])
        }
        frontier = next
      }
      return {
        ...raw,
        defaultBranch: projectGithub.defaultBaseBranch,
        existingBranches,
        prByBranch,
        mergedPrsByBranch
      }
    }
  )

  const githubFailure = <A>(
    effect: Effect.Effect<A, RepoGone | RateLimited | GitHubError>
  ) =>
    effect.pipe(
      Effect.map((value) => ({ ok: true as const, value })),
      Effect.catchTags({
        RepoGone: () =>
          Effect.succeed({
            ok: false as const,
            tokenStatus: "ok" as const,
            repoStatus: "gone" as const
          }),
        RateLimited: (error) =>
          Effect.succeed({
            ok: false as const,
            tokenStatus: "ok" as const,
            repoStatus: "ok" as const,
            refreshStatus: "rate_limited" as const,
            retryAt: error.resetAt
          }),
        GitHubError: () =>
          Effect.succeed({
            ok: false as const,
            tokenStatus: "ok" as const,
            repoStatus: "ok" as const,
            refreshStatus: "stale" as const
          })
      })
    )

  const fetchGitSnapshot = Effect.fn("TicketGit.fetchGitSnapshot")(function* (
    projectGithub: ProjectGithub.ProjectGithubIntegration,
    tickets: ReadonlyArray<StackedTicketEntry>,
    reads: GitHubReads
  ) {
    const branches = [
      ...new Set(
        tickets.flatMap((ticket) => [
          ...(ticket.branch && ticket.branch.length > 0 ? [ticket.branch] : []),
          ...(ticket.stack ?? []).map((layer) => layer.branch),
          ...mergeBasesAwaitingLanding(ticket)
        ])
      )
    ]
    const mergeBases = [...new Set(tickets.flatMap(mergeBasesAwaitingLanding))]
    return yield* githubFailure(
      reads
        .fetch(branches)
        .pipe(
          Effect.flatMap((raw) =>
            withMergeBaseChain(projectGithub, raw, branches, mergeBases, reads)
          )
        )
    )
  })

  const reconcileGitStates = Effect.fn("TicketGit.reconcileGitStates")(
    function* (
      project: TicketProject,
      projectGithub: ProjectGithub.ProjectGithubIntegration,
      tickets: ReadonlyArray<StackedTicketEntry>,
      raw: GitHub.RawProjectStates
    ) {
      const { orgSlug, slug } = project
      const plan = planTicketGitStates(tickets, raw, yield* DateTime.nowAsDate)
      const indexedTickets = new Map(
        tickets.map((ticket) => [ticket.id, ticket])
      )
      const states = { ...plan.states }
      const stackedTicketIds = tickets.flatMap((ticket) =>
        sameStack(ticket.stack ?? [], planStackPullRequests(ticket.stack, raw))
          ? []
          : [ticket.id]
      )
      const resurrected = tickets.flatMap((ticket) =>
        ticket.branchDeletedAt !== null &&
        ticket.branch !== null &&
        raw.existingBranches.has(ticket.branch)
          ? [ticket.id]
          : []
      )
      const resurrectedIds = new Set(resurrected)
      const branchesById = new Map<TicketId, TicketBranches>(
        tickets.map((ticket) => [ticket.id, ticket])
      )
      const changedTicketIds = new Set<TicketId>()
      const transitioned: Array<TransitionRecord> = []
      const written = new Map<TicketId, TicketDocs.TicketDocument>()
      const deleted = new Set<TicketId>()
      const writesById = new Map<
        TicketId,
        Parameters<typeof writeGitFields>[2]
      >(plan.writes.map((write) => [write.ticketId, write.patch]))
      const ticketIds = new Set([
        ...writesById.keys(),
        ...resurrectedIds,
        ...stackedTicketIds
      ])

      for (const ticketId of ticketIds) {
        const reconcile = Effect.gen(function* () {
          const ticket = yield* readTicket(project, ticketId).pipe(
            Effect.catchTags({
              MalformedTicketDocument: (error) =>
                Effect.logWarning("Skipping unreadable ticket for git state", {
                  orgSlug,
                  slug,
                  ticketId,
                  error
                }).pipe(Effect.as(null)),
              NotFound: () =>
                Effect.logDebug("Skipping vanished indexed ticket", {
                  orgSlug,
                  slug,
                  ticketId
                }).pipe(Effect.as(null))
            })
          )
          if (ticket === null) {
            delete states[ticketId]
            return
          }
          const indexedTicket = indexedTickets.get(ticketId)
          if (
            indexedTicket?.branch !== ticket.branch ||
            indexedTicket.updatedAt.getTime() !== ticket.updatedAt.getTime() ||
            indexedTicket.pr !== ticket.pr ||
            indexedTicket.prState !== ticket.prState ||
            ticket.updatedAt.getTime() > raw.fetchedAt.getTime()
          ) {
            states[ticketId] = pendingGitState(ticket, projectGithub)
            return
          }
          if (resurrectedIds.has(ticketId)) {
            yield* ticketBranchIndex.clearBranchStale(project, [ticketId])
            changedTicketIds.add(ticketId)
          }
          const stack = planStackPullRequests(ticket.stack, raw)
          const planned = writesById.get(ticketId)
          const patch = sameStack(ticket.stack ?? [], stack)
            ? planned
            : { ...planned, stack }
          if (!patch) return
          const next = yield* writeGitFields(project, ticket, patch).pipe(
            Effect.provideService(ActivityActor, ActivityActor.system("github"))
          )
          written.set(ticketId, next)
          branchesById.set(ticketId, {
            id: ticketId,
            branch: next.branch,
            stack: next.stack ?? []
          })
          if (next.status !== ticket.status && next.pr !== null) {
            transitioned.push({
              ticketId,
              fromStatus: ticket.status,
              toStatus: next.status,
              prNumber: next.pr
            })
          }
          changedTicketIds.add(ticketId)
        })
        yield* withTicketDocumentLock(orgSlug, slug, ticketId, reconcile).pipe(
          Effect.catchTags({
            NotFound: () =>
              Effect.sync(() => {
                delete states[ticketId]
              }),
            MalformedTicketDocument: (error) =>
              Effect.logWarning("Skipping unreadable ticket for git state", {
                orgSlug,
                slug,
                ticketId,
                error
              }).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    delete states[ticketId]
                  })
                )
              )
          })
        )
      }

      const fetchedAt = raw.fetchedAt
      const vanishedBranches = new Set(
        tickets.flatMap((ticket) =>
          ticket.branch !== null &&
          ticket.branchDeletedAt === null &&
          ticket.updatedAt.getTime() <= fetchedAt.getTime() &&
          !raw.existingBranches.has(ticket.branch)
            ? [ticket.branch]
            : []
        )
      )
      for (const branch of vanishedBranches) {
        const deletedAt = yield* DateTime.nowAsDate
        const ticketIds = tickets
          .filter(
            (ticket) =>
              ticket.branch === branch && ticket.branchDeletedAt === null
          )
          .map((ticket) => ticket.id)
        for (const ticketId of ticketIds) {
          changedTicketIds.add(makeTicketId(ticketId))
          deleted.add(makeTicketId(ticketId))
          yield* moveForDeletedBranch(
            {
              ticketDocs,
              ticketIndex,
              gitAutomation,
              ticketDocumentLock: { withTicketDocumentLock }
            },
            {
              ...project,
              ticketId,
              branch,
              repoId: projectGithub.repoId,
              isDefault: projectGithub.isDefault
            }
          )
        }
        yield* ticketBranchIndex.markBranchStale(
          project.projectId,
          projectGithub,
          branch,
          deletedAt
        )
      }

      return {
        ok: true,
        written,
        deleted,
        resurrected: resurrectedIds,
        response: {
          states,
          stacks: stacksOf(branchesById.values(), projectGithub, raw),
          refreshStatus: "fresh",
          changedTicketIds: [...changedTicketIds],
          transitioned,
          tokenStatus: "ok",
          repoStatus: "ok"
        }
      } satisfies RepositoryRefresh
    }
  )

  const refreshRepository = Effect.fn("TicketGit.refreshRepository")(function* (
    scope: ProjectScope["Service"],
    projectGithub: ProjectGithub.ProjectGithubIntegration,
    tickets: ReadonlyArray<StackedTicketEntry>,
    reads: GitHubReads
  ) {
    const result = yield* fetchGitSnapshot(projectGithub, tickets, reads)

    if (!result.ok) {
      const gone = result.repoStatus === "gone"
      return {
        ok: false,
        written: new Map(),
        deleted: new Set(),
        resurrected: new Set(),
        response: {
          states: gone
            ? {}
            : Object.fromEntries(
                tickets.map((ticket) => [
                  ticket.id,
                  pendingGitState(ticket, projectGithub)
                ])
              ),
          stacks: gone ? {} : stacksOf(tickets, projectGithub),
          transitioned: [],
          changedTicketIds: [],
          tokenStatus: result.tokenStatus,
          repoStatus: result.repoStatus,
          ...("refreshStatus" in result
            ? { refreshStatus: result.refreshStatus }
            : {}),
          ...("retryAt" in result ? { retryAt: result.retryAt } : {})
        }
      } satisfies RepositoryRefresh
    }

    const raw = result.value
    yield* pullRequestSnapshots.record(snapshotsOf(projectGithub.repoId, raw))

    if (raw.refreshStatus) {
      const snapshot = planTicketGitStates(
        tickets,
        raw,
        yield* DateTime.nowAsDate
      )
      return {
        ok: false,
        written: new Map(),
        deleted: new Set(),
        resurrected: new Set(),
        response: {
          states: Object.fromEntries(
            tickets.map((ticket) => [
              ticket.id,
              ticket.branch &&
              (raw.existingBranches.has(ticket.branch) ||
                raw.prByBranch.has(ticket.branch))
                ? snapshot.states[ticket.id]
                : pendingGitState(ticket, projectGithub)
            ])
          ),
          stacks: stacksOf(tickets, projectGithub, raw),
          transitioned: [],
          changedTicketIds: [],
          tokenStatus: "ok",
          repoStatus: "ok",
          refreshStatus: raw.refreshStatus,
          retryAt: raw.retryAt
        }
      } satisfies RepositoryRefresh
    }

    return yield* reconcileGitStates(scope, projectGithub, tickets, raw)
  })

  const notConnected: GitStatesResponse = {
    states: {},
    transitioned: [],
    tokenStatus: "ok",
    repoStatus: "not_connected"
  }

  const stackedTickets = Effect.fn("TicketGit.stackedTickets")(function* (
    scope: ProjectScope["Service"]
  ) {
    const [indexed, stacks] = yield* Effect.all(
      [ticketIndex.gitEntries(scope), ticketBranchIndex.stacksFor(scope)],
      { concurrency: 2 }
    )
    return indexed.map((ticket) =>
      Object.assign({ stack: stacks.get(ticket.id) ?? [] }, ticket)
    )
  })

  const storedSnapshots = Effect.fn("TicketGit.storedSnapshots")(function* (
    repositories: ReadonlyArray<ProjectGithub.ProjectGithubIntegration>,
    tickets: ReadonlyArray<StackedTicketEntry>
  ) {
    const snapshots = yield* pullRequestSnapshots.find(
      repositories.map((repository) => ({
        repositoryId: repository.repoId,
        numbers: tickets.flatMap((ticket) =>
          ProjectGithub.integrationForRepo(repositories, ticket.repoId)
            ?.repoId === repository.repoId
            ? pullRequestNumbers(ticket)
            : []
        )
      }))
    )
    return new Map(
      snapshots.map((snapshot) => [
        snapshotKey(snapshot.repositoryId, snapshot.number),
        snapshot
      ])
    )
  })

  const readGitStates = Effect.fn("TicketGit.readGitStates")(function* (
    include: (ticket: StackedTicketEntry) => boolean
  ) {
    const scope = yield* ProjectScope
    const repositories = yield* projectGithubLinks.integrations()
    if (repositories.length === 0) return notConnected

    const tickets = (yield* stackedTickets(scope)).filter(include)
    const repositoryOf = (ticket: StackedTicketEntry) =>
      ProjectGithub.integrationForRepo(repositories, ticket.repoId)
    const byNumber = yield* storedSnapshots(repositories, tickets)
    const branchesByRepository = new Map(
      repositories.map((repository) => [
        repository.repoId,
        snapshotBranches(
          repository,
          [...byNumber.values()].filter(
            (snapshot) => snapshot.repositoryId === repository.repoId
          )
        )
      ])
    )
    const status = yield* syncSchedule.status(scope.projectId)
    return {
      states: Object.fromEntries(
        tickets.map((ticket) => {
          const repository = repositoryOf(ticket)
          return [
            ticket.id,
            storedGitState(
              ticket,
              repository,
              repository === null || ticket.pr === null
                ? undefined
                : byNumber.get(snapshotKey(repository.repoId, ticket.pr))
            )
          ]
        })
      ),
      stacks: Object.fromEntries(
        tickets.flatMap((ticket) => {
          if (ticket.stack.length === 0) return []
          const repository = repositoryOf(ticket)
          const prByBranch =
            repository === null
              ? undefined
              : branchesByRepository.get(repository.repoId)
          return [
            [
              ticket.id,
              stackLayerStates(
                ticket.branch,
                ticket.stack,
                repository,
                prByBranch === undefined ? undefined : { prByBranch }
              )
            ]
          ]
        })
      ),
      transitioned: [],
      ...(status ?? { tokenStatus: "ok", repoStatus: "ok" })
    } satisfies GitStatesResponse
  })

  const unsettled = Effect.fn("TicketGit.unsettled")(function* (
    repositories: ReadonlyArray<ProjectGithub.ProjectGithubIntegration>,
    tickets: ReadonlyArray<StackedTicketEntry>
  ) {
    const stored = yield* storedSnapshots(repositories, tickets)
    return tickets.filter((ticket) => {
      const repository = ProjectGithub.integrationForRepo(
        repositories,
        ticket.repoId
      )
      return !settled(
        ticket,
        repository !== null &&
          ticket.pr !== null &&
          stored.get(snapshotKey(repository.repoId, ticket.pr))?.state ===
            "merged"
      )
    })
  })

  const statusOnly = (status: SyncStatus) =>
    ({ states: {}, transitioned: [], ...status }) satisfies GitStatesResponse

  const refreshTickets = Effect.fn("TicketGit.refreshTickets")(function* (
    ticketIds: ReadonlyArray<string>,
    background: boolean
  ) {
    const scope = yield* ProjectScope
    const startedAt = yield* DateTime.nowAsDate
    const repositories = yield* projectGithubLinks.integrations()
    const wanted = new Set(ticketIds)
    const tickets = (yield* stackedTickets(scope)).filter((ticket) =>
      wanted.has(ticket.id)
    )
    const unavailable = (ticket: StackedTicketEntry) => ({
      ticketId: ticket.id,
      load: ticket.branch === null ? ("settled" as const) : ("branch" as const),
      changed: false,
      failed: false,
      retryAt: null
    })
    yield* ticketSchedule.forget(
      scope.projectId,
      tickets.flatMap((ticket) =>
        ticket.archivedAt === null ? [] : [ticket.id]
      )
    )
    const active = tickets.filter((ticket) => ticket.archivedAt === null)
    if (repositories.length === 0) {
      yield* ticketSchedule.record(
        scope.projectId,
        startedAt,
        active.map(unavailable)
      )
      return notConnected
    }

    const repositoryOf = (ticket: StackedTicketEntry) =>
      ProjectGithub.integrationForRepo(repositories, ticket.repoId)
    const groups = yield* Effect.forEach(repositories, (repository) => {
      const owned = tickets.filter(
        (ticket) =>
          ticket.branch !== null &&
          repositoryOf(ticket)?.repoId === repository.repoId
      )
      return owned.length === 0
        ? Effect.succeed([])
        : Effect.map(
            background
              ? installationLimits.background([repository.installationId])
              : Effect.succeed({ allowed: true, retryAt: null }),
            (budget) => [{ repository, tickets: owned, budget }]
          )
    }).pipe(Effect.map((all) => all.flat()))
    const waiting = new Set<string>()
    for (const group of groups) {
      if (group.budget.allowed || group.budget.retryAt === null) continue
      const ids = group.tickets.map((ticket) => ticket.id)
      for (const id of ids) waiting.add(id)
      yield* ticketSchedule.postpone(scope.projectId, ids, group.budget.retryAt)
    }
    const results = yield* Effect.forEach(
      groups.filter((group) => !waiting.has(group.tickets[0]?.id ?? "")),
      (group) =>
        Effect.flatMap(
          background
            ? Effect.succeed(installationReads(group.repository))
            : readsFor(group.repository, scope.userId),
          (reads) =>
            refreshRepository(scope, group.repository, group.tickets, reads)
        ).pipe(Effect.map((result) => ({ ...group, result }))),
      { concurrency: 1 }
    )
    const resultOf = new Map<string, RepositoryRefresh>(
      results.flatMap(({ tickets: owned, result }) =>
        owned.map((ticket) => [ticket.id, result] as const)
      )
    )
    const now = yield* DateTime.nowAsDate
    yield* ticketSchedule.record(
      scope.projectId,
      startedAt,
      active
        .filter((ticket) => !waiting.has(ticket.id))
        .map((ticket) => {
          const result = resultOf.get(ticket.id)
          if (result === undefined) return unavailable(ticket)
          const written = result.written.get(ticket.id)
          const current = {
            ...ticket,
            ...(written === undefined
              ? null
              : {
                  branch: written.branch,
                  pr: written.pr,
                  prState: written.prState,
                  lastTransitionedPr: written.lastTransitionedPr,
                  stack: written.stack ?? []
                }),
            ...(result.resurrected.has(ticket.id)
              ? { branchDeletedAt: null }
              : null),
            ...(result.deleted.has(ticket.id) ? { branchDeletedAt: now } : null)
          }
          return {
            ticketId: ticket.id,
            load: ticketLoad(current),
            changed:
              (result.response.changedTicketIds ?? []).includes(ticket.id) ||
              result.response.transitioned.some(
                (record) => record.ticketId === ticket.id
              ),
            failed: !result.ok,
            retryAt:
              result.response.retryAt === undefined
                ? null
                : DateTime.toDate(
                    DateTime.makeUnsafe(result.response.retryAt * 1000)
                  )
          }
        })
    )

    const stored = (yield* syncSchedule.status(scope.projectId)) ?? {
      tokenStatus: "ok",
      repoStatus: "ok"
    }
    const refreshed = new Set(
      results.map(({ repository }) => repository.repoId)
    )
    const coversProject = repositories.every((repository) =>
      refreshed.has(repository.repoId)
    )
    const merged: GitStatesResponse =
      results.length === 0
        ? statusOnly(stored)
        : mergeGitStates([
            ...results.map(({ result }) => result.response),
            ...(coversProject ? [] : [statusOnly(stored)])
          ])
    const changed =
      merged.transitioned.length > 0 ||
      (merged.changedTicketIds?.length ?? 0) > 0
    if (results.length > 0) {
      yield* syncSchedule.recordStatus(
        scope.projectId,
        Struct.pick(merged, [
          "tokenStatus",
          "repoStatus",
          "refreshStatus",
          "retryAt"
        ]),
        changed
      )
    }
    const orphaned = tickets.filter(
      (ticket) => ticket.branch !== null && repositoryOf(ticket) === null
    )
    return {
      ...merged,
      states: {
        ...Object.fromEntries(
          orphaned.map((ticket) => [ticket.id, pendingGitState(ticket, null)])
        ),
        ...merged.states
      },
      stacks: {
        ...stacksOf(orphaned, null),
        ...merged.stacks
      }
    } satisfies GitStatesResponse
  })

  const discoverRepository = Effect.fn("TicketGit.discoverRepository")(
    function* (
      project: ProjectScope["Service"],
      projectGithub: ProjectGithub.ProjectGithubIntegration,
      tickets: ReadonlyArray<StackedTicketEntry>,
      knownIds: ReadonlySet<string>,
      branchQuery: string,
      resolveId: (id: TicketId) => TicketId,
      background: boolean
    ) {
      if (background) {
        const budget = yield* installationLimits.background([
          projectGithub.installationId
        ])
        if (!budget.allowed && budget.retryAt !== null) {
          return {
            status: {
              tokenStatus: "ok",
              repoStatus: "ok",
              refreshStatus: "rate_limited",
              retryAt: Math.ceil(budget.retryAt.getTime() / 1000)
            } satisfies SyncStatus,
            linked: []
          }
        }
      }
      const knownBranches = new Set(
        tickets.flatMap((ticket) => [...ticketBranches(ticket)])
      )
      const reads = background
        ? installationReads(projectGithub)
        : yield* readsFor(projectGithub, project.userId)
      const result = yield* githubFailure(
        reads.discover(
          branchQuery,
          knownBranches,
          background ? InstallationLimits.USER_RESERVE : undefined
        )
      )
      if (!result.ok) {
        return { status: Struct.omit(result, ["ok"]), linked: [] }
      }
      const raw = result.value
      if (raw.refreshStatus) {
        return {
          status: {
            tokenStatus: "ok",
            repoStatus: "ok",
            refreshStatus: raw.refreshStatus,
            ...(raw.retryAt === undefined ? null : { retryAt: raw.retryAt })
          } satisfies SyncStatus,
          linked: []
        }
      }
      yield* pullRequestSnapshots.record(snapshotsOf(projectGithub.repoId, raw))
      const closingLinks = planClosingBranchLinks(
        tickets,
        projectGithub.defaultBaseBranch,
        raw.openPullRequestText,
        raw.prByBranch,
        knownIds,
        resolveId
      )
      const automaticLinks = new Map([
        ...closingLinks,
        ...planAutomaticBranchLinks(
          tickets,
          raw.existingBranches,
          projectGithub.defaultBaseBranch,
          raw.openPullRequestText,
          raw.prByBranch,
          knownIds,
          resolveId
        )
      ])
      const automaticStacks = planAutomaticStacks(
        tickets,
        automaticLinks,
        raw.existingBranches,
        projectGithub.defaultBaseBranch,
        raw.openPullRequestText,
        raw.prByBranch,
        knownIds,
        resolveId
      )
      const indexed = new Map(tickets.map((ticket) => [ticket.id, ticket]))
      const linked: Array<TicketId> = []
      const ticketIds = new Set([
        ...automaticLinks.keys(),
        ...automaticStacks.keys()
      ])
      for (const ticketId of ticketIds) {
        const automaticBranch = automaticLinks.get(ticketId)
        const automaticLayers = automaticStacks.get(ticketId) ?? []
        const link = Effect.gen(function* () {
          const ticket = yield* readTicket(project, ticketId)
          const indexedTicket = indexed.get(ticketId)
          if (
            indexedTicket === undefined ||
            ticket.updatedAt.getTime() !== indexedTicket.updatedAt.getTime()
          ) {
            return
          }
          if (automaticBranch === undefined) {
            if (
              ticket.branch !== indexedTicket.branch ||
              ProjectGithub.integrationForRepo([projectGithub], ticket.repo)
                ?.repoId !== projectGithub.repoId
            ) {
              return
            }
          } else if (
            ticket.branch !== null ||
            ticket.branchAutoLinkDisabled ||
            (ticket.ignoredBranches ?? []).includes(automaticBranch) ||
            ticket.archivedAt !== null ||
            (closingLinks.get(ticketId) !== automaticBranch &&
              (yield* ticketBranchIndex.isRepositoryBranchAttached(
                projectGithub.repoId,
                automaticBranch
              )))
          ) {
            return
          }
          const current = new Set((ticket.stack ?? []).map((l) => l.branch))
          const addedLayers = yield* Effect.filter(automaticLayers, (layer) =>
            current.has(layer.branch)
              ? Effect.succeed(false)
              : Effect.map(
                  ticketBranchIndex.isRepositoryBranchAttached(
                    projectGithub.repoId,
                    layer.branch
                  ),
                  (attached) => !attached
                )
          )
          if (automaticBranch === undefined && addedLayers.length === 0) return
          yield* writeGitFields(project, ticket, {
            ...(automaticBranch === undefined
              ? null
              : {
                  repo: projectGithub.repoId,
                  branch: automaticBranch,
                  pr: null,
                  prState: null,
                  prDraft: false,
                  lastTransitionedPr: null
                }),
            ...(addedLayers.length === 0
              ? null
              : { stack: [...(ticket.stack ?? []), ...addedLayers] })
          }).pipe(
            Effect.provideService(ActivityActor, ActivityActor.system("github"))
          )
          linked.push(ticketId)
          yield* ticketSchedule.markDue(
            project.projectId,
            [ticketId],
            SYNC_PRIORITY.webhook
          )
        })
        yield* withTicketDocumentLock(
          project.orgSlug,
          project.slug,
          ticketId,
          withRepositoryBranchLock(projectGithub.repoId, link)
        ).pipe(
          Effect.catchTags({
            NotFound: () => Effect.void,
            MalformedTicketDocument: (error) =>
              Effect.logWarning("Skipping unreadable ticket for discovery", {
                orgSlug: project.orgSlug,
                slug: project.slug,
                ticketId,
                error
              })
          })
        )
      }
      return {
        status: {
          tokenStatus: "ok",
          repoStatus: "ok",
          refreshStatus: "fresh"
        } satisfies SyncStatus,
        linked
      }
    }
  )

  const discoverBranches = Effect.fn("TicketGit.discoverBranches")(function* (
    background: boolean
  ) {
    const scope = yield* ProjectScope
    const startedAt = yield* DateTime.nowAsDate
    const repositories = yield* projectGithubLinks.integrations()
    const webhooksArriving = yield* installationLimits.webhooksArriving(
      repositories.map((repository) => repository.installationId)
    )
    const record = (status: SyncStatus, changed: boolean) =>
      syncSchedule.recordDiscovery(scope.projectId, {
        startedAt,
        status,
        webhooksArriving,
        changed
      })
    if (repositories.length === 0) {
      const status = Struct.pick(notConnected, ["tokenStatus", "repoStatus"])
      yield* record(status, false)
      return { linked: [], status }
    }
    const tickets = yield* stackedTickets(scope)
    const discoveryTicket = tickets.find((ticket) => ticket.archivedAt === null)
    if (discoveryTicket === undefined) {
      const status: SyncStatus = { tokenStatus: "ok", repoStatus: "ok" }
      yield* record(status, false)
      return { linked: [], status }
    }
    const branchQuery = `${discoveryTicket.id.slice(0, discoveryTicket.id.lastIndexOf("-"))}-`
    const knownIds = new Set<string>(tickets.map((ticket) => ticket.id))
    const keys = yield* ticketIndex.projectKeys(scope)
    const resolveId = (id: TicketId) => resolveTicketId(keys, id)
    const repositoryOf = (ticket: StackedTicketEntry) =>
      ProjectGithub.integrationForRepo(repositories, ticket.repoId)
    const results = yield* Effect.forEach(
      repositories,
      (repository) =>
        discoverRepository(
          scope,
          repository,
          tickets.filter(
            (ticket) =>
              ticket.branch === null ||
              repositoryOf(ticket)?.repoId === repository.repoId
          ),
          knownIds,
          branchQuery,
          resolveId,
          background
        ),
      { concurrency: 1 }
    )
    const linked = results.flatMap((result) => result.linked)
    const merged = mergeGitStates(
      results.map((result) => ({
        states: {},
        transitioned: [],
        ...result.status
      }))
    )
    const status = Struct.pick(merged, [
      "tokenStatus",
      "repoStatus",
      "refreshStatus",
      "retryAt"
    ])
    yield* record(status, linked.length > 0)
    return { linked, status }
  })

  const refreshDue = Effect.fn("TicketGit.refreshDue")(function* (
    ticketIds: ReadonlyArray<string>
  ) {
    yield* refreshTickets(ticketIds, true)
  })

  const discoverDue = Effect.fn("TicketGit.discoverDue")(function* () {
    yield* discoverBranches(true)
  })

  const runSync = Effect.fn("TicketGit.runSync")(function* () {
    const scope = yield* ProjectScope
    const discovery = yield* discoverBranches(false)
    const repositories = yield* projectGithubLinks.integrations()
    if (repositories.length === 0) return notConnected
    const tickets = yield* stackedTickets(scope)
    const active = yield* unsettled(repositories, tickets)
    const refreshed = yield* refreshTickets(
      active.map((ticket) => ticket.id),
      false
    )
    const stateNow = yield* readGitStates(everyTicket)
    const linked = discovery.linked
    return {
      ...mergeGitStates([refreshed, statusOnly(discovery.status)]),
      states: { ...stateNow.states, ...refreshed.states },
      stacks: { ...stateNow.stacks, ...refreshed.stacks },
      changedTicketIds: [
        ...new Set([...linked, ...(refreshed.changedTicketIds ?? [])])
      ]
    } satisfies GitStatesResponse
  })

  const startSync = Effect.fn("TicketGit.startSync")(function* (
    scope: ProjectScope["Service"]
  ) {
    const running = yield* FiberMap.get(syncs, scope.projectId)
    if (Option.isSome(running)) return running.value
    const startedAt = yield* DateTime.nowAsDate
    return yield* FiberMap.run(
      syncs,
      scope.projectId,
      runSync().pipe(
        Effect.tapCause((cause) =>
          Effect.logWarning("Git state sync failed", {
            projectId: scope.projectId,
            cause
          }).pipe(
            Effect.andThen(
              syncSchedule.recordFailure(scope.projectId, startedAt)
            )
          )
        ),
        Effect.provideService(ProjectScope, scope)
      )
    )
  })

  const syncGitStates = Effect.fn("TicketGit.syncGitStates")(function* () {
    const scope = yield* ProjectScope
    return yield* Fiber.join(yield* startSync(scope))
  })

  const refreshTicket = Effect.fn("TicketGit.refreshTicket")(function* (
    ticketId: string
  ) {
    const refreshed = yield* refreshTickets([ticketId], false)
    const stateNow = yield* readGitStates(onlyTicket(ticketId))
    return {
      ...refreshed,
      states: { ...stateNow.states, ...refreshed.states },
      stacks: { ...stateNow.stacks, ...refreshed.stacks }
    } satisfies GitStatesResponse
  })

  const getGitState = Effect.fn("TicketGit.getGitState")(function* (
    ticketId: string | undefined,
    options: Readonly<{ sync: boolean }>
  ) {
    if (ticketId === undefined) {
      return yield* options.sync ? syncGitStates() : readGitStates(everyTicket)
    }
    const all: GitStatesResponse = yield* options.sync
      ? refreshTicket(ticketId)
      : readGitStates(onlyTicket(ticketId))
    const single = all.states[ticketId]
    const stack = all.stacks?.[ticketId]
    return {
      ...all,
      states: single ? { [ticketId]: single } : {},
      stacks: stack ? { [ticketId]: stack } : {},
      changedTicketIds: all.changedTicketIds?.filter((id) => id === ticketId),
      transitioned: all.transitioned.filter((t) => t.ticketId === ticketId)
    } satisfies GitStatesResponse
  })

  const markingDue =
    (id: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.tap(effect, () =>
        Effect.flatMap(ProjectScope, (scope) =>
          ticketSchedule.markDue(scope.projectId, [id], SYNC_PRIORITY.user)
        )
      )

  return TicketGit.of({
    createBranch: (id, input) => markingDue(id)(createBranch(id, input)),
    attachBranch: (id, input) => markingDue(id)(attachBranch(id, input)),
    openPr: (id, input) => markingDue(id)(openPr(id, input)),
    clearBranch,
    stackBranch: (id, input) => markingDue(id)(stackBranch(id, input)),
    unstackBranch,
    getGitState,
    listGitStates: () => readGitStates(hasGit),
    syncGitStates,
    refreshDue,
    discoverDue
  })
})

export const layer = Layer.effect(TicketGit, make)
