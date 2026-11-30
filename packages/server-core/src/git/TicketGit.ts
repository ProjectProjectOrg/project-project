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
import * as ProjectGitAutomation from "./ProjectGitAutomation"
import { stackLayerFor, ticketBranches } from "./stack"
import { stackLayerStates } from "./stackLayerStates"
import {
  planAutomaticBranchLinks,
  planAutomaticStacks,
  planStackPullRequests,
  planTicketGitStates
} from "./statePlanner"
import { snapshotBranches, snapshotsOf, storedGitState } from "./storedGitState"
import type { SyncLoad } from "./syncSchedule"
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

const syncLoad = (tickets: ReadonlyArray<StackedTicketEntry>) => {
  if (
    tickets.some(
      (ticket) =>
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
    )
  ) {
    return "open_pull_requests" satisfies SyncLoad
  }
  return (
    tickets.some(
      (ticket) => ticket.archivedAt === null && ticket.branchDeletedAt === null
    )
      ? "branches"
      : "settled"
  ) satisfies SyncLoad
}

type StackedTicketEntry = TicketIndex.TicketGitEntry &
  Readonly<{
    stack: ReadonlyArray<TicketBranchEntry>
  }>

type SyncResult = Readonly<{
  merged: GitStatesResponse
  orphaned: ReadonlyArray<StackedTicketEntry>
}>

const sameStack = Schema.toEquivalence(Schema.Array(TicketBranchEntry))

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
    refreshGitStates: () => Effect.Effect<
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
    SyncResult | null,
    NotFound | Markdown.MarkdownError
  >()
  const syncSchedule = yield* GitSyncSchedule.GitSyncSchedule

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

        const exists = yield* github.branchExistsInstallation(
          projectGithub.installationId,
          projectGithub.repoOwner,
          projectGithub.repoName,
          input.name
        )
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
        const exists = yield* github.branchExistsInstallation(
          projectGithub.installationId,
          projectGithub.repoOwner,
          projectGithub.repoName,
          input.name
        )
        if (!exists) {
          return yield* new BranchNotFound({ name: input.name })
        }
        const snapshot = yield* github.fetchInstallationProjectStates(
          projectGithub.installationId,
          projectGithub.repoOwner,
          projectGithub.repoName,
          [input.name]
        )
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
      mergeBases: ReadonlyArray<string>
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
        const more = yield* github.fetchInstallationProjectStates(
          projectGithub.installationId,
          projectGithub.repoOwner,
          projectGithub.repoName,
          next
        )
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

  const fetchGitSnapshot = Effect.fn("TicketGit.fetchGitSnapshot")(function* (
    projectGithub: ProjectGithub.ProjectGithubIntegration,
    tickets: ReadonlyArray<StackedTicketEntry>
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
    const discoveryTicket = tickets.find((ticket) => ticket.archivedAt === null)
    const branchQuery = discoveryTicket
      ? `${discoveryTicket.id.slice(0, discoveryTicket.id.lastIndexOf("-"))}-`
      : undefined
    return yield* github
      .fetchInstallationProjectStates(
        projectGithub.installationId,
        projectGithub.repoOwner,
        projectGithub.repoName,
        branches,
        branchQuery
      )
      .pipe(
        Effect.flatMap((raw) =>
          withMergeBaseChain(projectGithub, raw, branches, mergeBases)
        ),
        Effect.map((raw) => ({ ok: true as const, raw })),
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
  })

  const reconcileGitStates = Effect.fn("TicketGit.reconcileGitStates")(
    function* (
      project: TicketProject,
      projectGithub: ProjectGithub.ProjectGithubIntegration,
      tickets: ReadonlyArray<StackedTicketEntry>,
      raw: GitHub.RawProjectStates,
      knownIds: ReadonlySet<string>
    ) {
      const { orgSlug, slug } = project
      const keys = yield* ticketIndex.projectKeys(project)
      const resolveId = (id: TicketId) => resolveTicketId(keys, id)
      const automaticLinks = planAutomaticBranchLinks(
        tickets,
        raw.existingBranches,
        projectGithub.defaultBaseBranch,
        raw.openPullRequestText,
        raw.prByBranch,
        knownIds,
        resolveId
      )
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
      const stackedTicketIds = tickets.flatMap((ticket) =>
        automaticStacks.has(ticket.id) ||
        !sameStack(ticket.stack ?? [], planStackPullRequests(ticket.stack, raw))
          ? [ticket.id]
          : []
      )
      const plannedTickets = tickets.map((ticket) => {
        const branch = automaticLinks.get(ticket.id)
        return branch
          ? {
              ...ticket,
              branch,
              pr: null,
              prState: null,
              lastTransitionedPr: null
            }
          : ticket
      })
      const plan = planTicketGitStates(
        plannedTickets,
        raw,
        yield* DateTime.nowAsDate
      )
      const indexedTickets = new Map(
        tickets.map((ticket) => [ticket.id, ticket])
      )
      const states = { ...plan.states }
      const staleTicketIds = new Set<string>()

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
      const writesById = new Map<
        TicketId,
        Parameters<typeof writeGitFields>[2]
      >(plan.writes.map((write) => [write.ticketId, write.patch]))
      for (const [ticketId, branch] of automaticLinks) {
        writesById.set(ticketId, {
          repo: projectGithub.repoId,
          branch,
          pr: null,
          prState: null,
          prDraft: false,
          lastTransitionedPr: null,
          ...writesById.get(ticketId)
        })
      }
      const ticketIds = new Set([
        ...writesById.keys(),
        ...resurrectedIds,
        ...stackedTicketIds
      ])

      for (const ticketId of ticketIds) {
        const automaticBranch = automaticLinks.get(ticketId)
        const automaticLayers = automaticStacks.get(ticketId) ?? []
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
            staleTicketIds.add(ticketId)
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
            staleTicketIds.add(ticketId)
            states[ticketId] = pendingGitState(ticket, projectGithub)
            return
          }
          if (automaticBranch) {
            const attached =
              yield* ticketBranchIndex.isRepositoryBranchAttached(
                projectGithub.repoId,
                automaticBranch
              )
            if (
              ticket.branchAutoLinkDisabled ||
              (ticket.ignoredBranches ?? []).includes(automaticBranch) ||
              ticket.archivedAt !== null ||
              attached
            ) {
              staleTicketIds.add(ticketId)
              states[ticketId] = pendingGitState(ticket, projectGithub)
              return
            }
          }
          if (resurrectedIds.has(ticketId)) {
            yield* ticketBranchIndex.clearBranchStale(project, [ticketId])
            changedTicketIds.add(ticketId)
          }
          const addedLayers = yield* Effect.filter(automaticLayers, (layer) =>
            Effect.map(
              ticketBranchIndex.isRepositoryBranchAttached(
                projectGithub.repoId,
                layer.branch
              ),
              (attached) => !attached
            )
          )
          const stack = [
            ...planStackPullRequests(ticket.stack, raw),
            ...addedLayers
          ]
          const planned = writesById.get(ticketId)
          const patch = sameStack(ticket.stack ?? [], stack)
            ? planned
            : { ...planned, stack }
          if (!patch) return
          const next = yield* writeGitFields(project, ticket, patch).pipe(
            Effect.provideService(ActivityActor, ActivityActor.system("github"))
          )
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
        yield* withTicketDocumentLock(
          orgSlug,
          slug,
          ticketId,
          automaticBranch || automaticLayers.length > 0
            ? withRepositoryBranchLock(projectGithub.repoId, reconcile)
            : reconcile
        ).pipe(
          Effect.catchTags({
            NotFound: () =>
              Effect.sync(() => {
                staleTicketIds.add(ticketId)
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
                    staleTicketIds.add(ticketId)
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
        states,
        stacks: stacksOf(branchesById.values(), projectGithub, raw),
        refreshStatus: "fresh",
        changedTicketIds: [...changedTicketIds],
        transitioned,
        tokenStatus: "ok",
        repoStatus: "ok"
      } satisfies GitStatesResponse
    }
  )

  const repositoryGitStates = Effect.fn("TicketGit.repositoryGitStates")(
    function* (
      scope: ProjectScope["Service"],
      projectGithub: ProjectGithub.ProjectGithubIntegration,
      tickets: ReadonlyArray<StackedTicketEntry>,
      knownIds: ReadonlySet<string>
    ) {
      const result = yield* fetchGitSnapshot(projectGithub, tickets)

      if (!result.ok) {
        const gone = result.repoStatus === "gone"
        return {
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
        } satisfies GitStatesResponse
      }

      yield* pullRequestSnapshots.record(
        snapshotsOf(projectGithub.repoId, result.raw)
      )

      if (result.raw.refreshStatus) {
        const snapshot = planTicketGitStates(
          tickets,
          result.raw,
          yield* DateTime.nowAsDate
        )
        return {
          states: Object.fromEntries(
            tickets.map((ticket) => [
              ticket.id,
              ticket.branch &&
              (result.raw.existingBranches.has(ticket.branch) ||
                result.raw.prByBranch.has(ticket.branch))
                ? snapshot.states[ticket.id]
                : pendingGitState(ticket, projectGithub)
            ])
          ),
          stacks: stacksOf(tickets, projectGithub, result.raw),
          transitioned: [],
          changedTicketIds: [],
          tokenStatus: "ok",
          repoStatus: "ok",
          refreshStatus: result.raw.refreshStatus,
          retryAt: result.raw.retryAt
        } satisfies GitStatesResponse
      }

      return yield* reconcileGitStates(
        scope,
        projectGithub,
        tickets,
        result.raw,
        knownIds
      )
    }
  )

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

  const readGitStates = Effect.fn("TicketGit.readGitStates")(function* () {
    const scope = yield* ProjectScope
    const repositories = yield* projectGithubLinks.integrations()
    if (repositories.length === 0) return notConnected

    const tickets = yield* stackedTickets(scope)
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

  const runSync = Effect.fn("TicketGit.runSync")(function* () {
    const scope = yield* ProjectScope
    const startedAt = yield* DateTime.nowAsDate
    const repositories = yield* projectGithubLinks.integrations()
    if (repositories.length === 0) {
      yield* syncSchedule.recordSync(scope.projectId, {
        startedAt,
        status: Struct.pick(notConnected, ["tokenStatus", "repoStatus"]),
        load: "settled",
        changed: false
      })
      return null
    }

    const tickets = yield* stackedTickets(scope)
    const knownIds = new Set<string>(tickets.map((ticket) => ticket.id))
    const repositoryOf = (ticket: StackedTicketEntry) =>
      ProjectGithub.integrationForRepo(repositories, ticket.repoId)
    const stored = yield* storedSnapshots(repositories, tickets)
    const active = tickets.filter((ticket) => {
      const repository = repositoryOf(ticket)
      return !settled(
        ticket,
        repository !== null &&
          ticket.pr !== null &&
          stored.get(snapshotKey(repository.repoId, ticket.pr))?.state ===
            "merged"
      )
    })
    const orphaned = active.filter(
      (ticket) => ticket.branch !== null && repositoryOf(ticket) === null
    )
    const results = yield* Effect.forEach(
      repositories,
      (repository) =>
        repositoryGitStates(
          scope,
          repository,
          active.filter(
            (ticket) =>
              ticket.branch === null ||
              repositoryOf(ticket)?.repoId === repository.repoId
          ),
          knownIds
        ),
      { concurrency: 1 }
    )
    const merged = mergeGitStates(results)
    const changed =
      merged.transitioned.length > 0 ||
      (merged.changedTicketIds?.length ?? 0) > 0
    yield* syncSchedule.recordSync(scope.projectId, {
      startedAt,
      status: Struct.pick(merged, [
        "tokenStatus",
        "repoStatus",
        "refreshStatus",
        "retryAt"
      ]),
      load: changed ? "open_pull_requests" : syncLoad(active),
      changed
    })
    return { merged, orphaned }
  })

  const respondAfterSync = Effect.fn("TicketGit.respondAfterSync")(function* (
    synced: SyncResult | null
  ) {
    if (synced === null) return notConnected
    const { merged, orphaned } = synced
    const stateNow = yield* readGitStates()
    return {
      ...merged,
      states: {
        ...stateNow.states,
        ...Object.fromEntries(
          orphaned.map((ticket) => [ticket.id, pendingGitState(ticket, null)])
        ),
        ...merged.states
      },
      stacks: {
        ...stateNow.stacks,
        ...stacksOf(orphaned, null),
        ...merged.stacks
      }
    } satisfies GitStatesResponse
  })

  const startSync = Effect.fn("TicketGit.startSync")(function* (
    scope: ProjectScope["Service"]
  ) {
    const running = yield* FiberMap.get(syncs, scope.projectId)
    if (Option.isSome(running)) return running.value
    return yield* FiberMap.run(
      syncs,
      scope.projectId,
      runSync().pipe(
        Effect.tapCause((cause) =>
          Effect.logWarning("Git state sync failed", {
            projectId: scope.projectId,
            cause
          }).pipe(Effect.andThen(syncSchedule.recordFailure(scope.projectId)))
        ),
        Effect.provideService(ProjectScope, scope)
      )
    )
  })

  const syncGitStates = Effect.fn("TicketGit.syncGitStates")(function* () {
    const scope = yield* ProjectScope
    return yield* respondAfterSync(yield* Fiber.join(yield* startSync(scope)))
  })

  const refreshGitStates = Effect.fn("TicketGit.refreshGitStates")(
    function* () {
      const scope = yield* ProjectScope
      yield* Fiber.join(yield* startSync(scope))
    }
  )

  const getGitState = Effect.fn("TicketGit.getGitState")(function* (
    ticketId: string | undefined,
    options: Readonly<{ sync: boolean }>
  ) {
    const all: GitStatesResponse = yield* options.sync
      ? syncGitStates()
      : readGitStates()
    if (ticketId === undefined) return all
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

  const requestingSync = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.tap(effect, () =>
      Effect.flatMap(ProjectScope, (scope) =>
        syncSchedule.requestSync([scope.projectId])
      )
    )

  return TicketGit.of({
    createBranch: (id, input) => requestingSync(createBranch(id, input)),
    attachBranch: (id, input) => requestingSync(attachBranch(id, input)),
    openPr: (id, input) => requestingSync(openPr(id, input)),
    clearBranch,
    stackBranch: (id, input) => requestingSync(stackBranch(id, input)),
    unstackBranch,
    getGitState,
    listGitStates: readGitStates,
    syncGitStates,
    refreshGitStates
  })
})

export const layer = Layer.effect(TicketGit, make)
