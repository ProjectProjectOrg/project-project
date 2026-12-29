import {
  type GitHubError,
  GitStatesResponse,
  ProjectScope,
  type RateLimited,
  type RepoGone,
  type TransitionRecord,
  TicketBranchEntry,
  TicketId,
  resolveTicketId,
  ActivityActor,
  type NotFound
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
import { pendingGitState } from "../tickets/ticketPresentation"
import type { TicketProject } from "../tickets/ticketProject"
import * as TicketView from "../tickets/TicketView"
import { moveForDeletedBranch } from "./automationMoves"
import {
  mergeBasesAwaitingLanding,
  mergeGitStates,
  pullRequestNumbers,
  settled,
  snapshotKey,
  stacksOf,
  statusOnly,
  ticketLoad,
  unavailable,
  type StackedTicketEntry,
  type LinkedBranches
} from "./gitStates"
import * as GitSyncSchedule from "./GitSyncSchedule"
import type { SyncStatus } from "./GitSyncSchedule"
import * as GitTicketSchedule from "./GitTicketSchedule"
import * as ProjectGitAutomation from "./ProjectGitAutomation"
import { ticketBranches } from "./stack"
import { stackLayerStates } from "./stackLayerStates"
import {
  planAutomaticBranchLinks,
  planClosingBranchLinks,
  planAutomaticStacks,
  planStackPullRequests,
  planTicketGitStates
} from "./statePlanner"
import { snapshotBranches, snapshotsOf, storedGitState } from "./storedGitState"
import { SYNC_PRIORITY } from "./syncSchedule"
import * as TicketBranchIndex from "./TicketBranchIndex"
import * as TicketGitIO from "./TicketGitIO"

const makeTicketId = Schema.decodeUnknownSync(TicketId)

const everyTicket = () => true

const hasGit = (ticket: StackedTicketEntry) =>
  ticket.branch !== null || ticket.stack.length > 0

const onlyTicket = (ticketId: string) => (ticket: StackedTicketEntry) =>
  ticket.id === ticketId

const sameStack = Schema.toEquivalence(Schema.Array(TicketBranchEntry))

type RepositoryRefresh = Readonly<{
  ok: boolean
  written: ReadonlyMap<string, TicketDocs.TicketDocument>
  deleted: ReadonlySet<string>
  resurrected: ReadonlySet<string>
  response: GitStatesResponse
}>

export class TicketGitSync extends Context.Service<
  TicketGitSync,
  Readonly<{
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
>()("@pp/server-core/git/TicketGitSync") {}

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

const make = Effect.gen(function* () {
  const ticketDocs = yield* TicketDocs.TicketDocs
  const { withTicketDocumentLock, withRepositoryBranchLock } =
    yield* TicketDocumentLock.TicketDocumentLock
  const projectGithubLinks = yield* ProjectGithub.ProjectGithub
  const gitAutomation = yield* ProjectGitAutomation.ProjectGitAutomation
  const ticketIndex = yield* TicketIndex.TicketIndex
  const ticketBranchIndex = yield* TicketBranchIndex.TicketBranchIndex
  const pullRequestSnapshots = yield* PullRequestSnapshots.PullRequestSnapshots
  const { readTicket } = yield* TicketView.TicketView
  const {
    write: writeGitFields,
    installationReads,
    readsFor
  } = yield* TicketGitIO.TicketGitIO
  const syncs = yield* FiberMap.make<
    string,
    GitStatesResponse,
    NotFound | Markdown.MarkdownError
  >()
  const syncSchedule = yield* GitSyncSchedule.GitSyncSchedule
  const ticketSchedule = yield* GitTicketSchedule.GitTicketSchedule
  const installationLimits = yield* InstallationLimits.InstallationLimits

  const withMergeBaseChain = Effect.fn("TicketGitSync.withMergeBaseChain")(
    function* (
      projectGithub: ProjectGithub.ProjectGithubIntegration,
      raw: GitHub.RawProjectStates,
      requested: ReadonlyArray<string>,
      mergeBases: ReadonlyArray<string>,
      reads: TicketGitIO.GitHubReads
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

  const fetchGitSnapshot = Effect.fn("TicketGitSync.fetchGitSnapshot")(
    function* (
      projectGithub: ProjectGithub.ProjectGithubIntegration,
      tickets: ReadonlyArray<StackedTicketEntry>,
      reads: TicketGitIO.GitHubReads
    ) {
      const branches = [
        ...new Set(
          tickets.flatMap((ticket) => [
            ...(ticket.branch && ticket.branch.length > 0
              ? [ticket.branch]
              : []),
            ...(ticket.stack ?? []).map((layer) => layer.branch),
            ...mergeBasesAwaitingLanding(ticket)
          ])
        )
      ]
      const mergeBases = [
        ...new Set(tickets.flatMap(mergeBasesAwaitingLanding))
      ]
      return yield* githubFailure(
        reads
          .fetch(branches)
          .pipe(
            Effect.flatMap((raw) =>
              withMergeBaseChain(
                projectGithub,
                raw,
                branches,
                mergeBases,
                reads
              )
            )
          )
      )
    }
  )

  const reconcileGitStates = Effect.fn("TicketGitSync.reconcileGitStates")(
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
      const branchesById = new Map<TicketId, LinkedBranches>(
        tickets.map((ticket) => [ticket.id, ticket])
      )
      const changedTicketIds = new Set<TicketId>()
      const transitioned: Array<TransitionRecord> = []
      const written = new Map<TicketId, TicketDocs.TicketDocument>()
      const deleted = new Set<TicketId>()
      const writesById = new Map<TicketId, TicketGitIO.TicketGitPatch>(
        plan.writes.map((write) => [write.ticketId, write.patch])
      )
      const ticketIds = new Set([
        ...writesById.keys(),
        ...resurrectedIds,
        ...stackedTicketIds
      ])

      for (const ticketId of ticketIds) {
        const reconcile = Effect.gen(function* () {
          const ticket = yield* readTicket(project, ticketId)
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
              Effect.logDebug("Skipping vanished indexed ticket", {
                orgSlug,
                slug,
                ticketId
              }).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    delete states[ticketId]
                  })
                )
              ),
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
        const ticketIds = tickets.flatMap((ticket) =>
          ticket.branch === branch && ticket.branchDeletedAt === null
            ? [ticket.id]
            : []
        )
        for (const ticketId of ticketIds) {
          changedTicketIds.add(makeTicketId(ticketId))
          deleted.add(makeTicketId(ticketId))
          yield* moveForDeletedBranch(
            {
              ticketDocs,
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

  const refreshRepository = Effect.fn("TicketGitSync.refreshRepository")(
    function* (
      scope: ProjectScope["Service"],
      projectGithub: ProjectGithub.ProjectGithubIntegration,
      tickets: ReadonlyArray<StackedTicketEntry>,
      reads: TicketGitIO.GitHubReads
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
              : null),
            ...("retryAt" in result ? { retryAt: result.retryAt } : null)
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
    }
  )

  const notConnected: GitStatesResponse = {
    states: {},
    transitioned: [],
    tokenStatus: "ok",
    repoStatus: "not_connected"
  }

  const stackedTickets = Effect.fn("TicketGitSync.stackedTickets")(function* (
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

  const storedSnapshots = Effect.fn("TicketGitSync.storedSnapshots")(function* (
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

  const readGitStates = Effect.fn("TicketGitSync.readGitStates")(function* (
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

  const unsettled = Effect.fn("TicketGitSync.unsettled")(function* (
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

  const refreshTickets = Effect.fn("TicketGitSync.refreshTickets")(function* (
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

  const discoverRepository = Effect.fn("TicketGitSync.discoverRepository")(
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

  const discoverBranches = Effect.fn("TicketGitSync.discoverBranches")(
    function* (background: boolean) {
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
      const discoveryTicket = tickets.find(
        (ticket) => ticket.archivedAt === null
      )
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
        results.map((result) => statusOnly(result.status))
      )
      const status = Struct.pick(merged, [
        "tokenStatus",
        "repoStatus",
        "refreshStatus",
        "retryAt"
      ])
      yield* record(status, linked.length > 0)
      return { linked, status }
    }
  )

  const refreshDue = Effect.fn("TicketGitSync.refreshDue")(function* (
    ticketIds: ReadonlyArray<string>
  ) {
    yield* refreshTickets(ticketIds, true)
  })

  const discoverDue = Effect.fn("TicketGitSync.discoverDue")(function* () {
    yield* discoverBranches(true)
  })

  const runSync = Effect.fn("TicketGitSync.runSync")(function* () {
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

  const startSync = Effect.fn("TicketGitSync.startSync")(function* (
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

  const syncGitStates = Effect.fn("TicketGitSync.syncGitStates")(function* () {
    const scope = yield* ProjectScope
    return yield* Fiber.join(yield* startSync(scope))
  })

  const refreshTicket = Effect.fn("TicketGitSync.refreshTicket")(function* (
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

  const getGitState = Effect.fn("TicketGitSync.getGitState")(function* (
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

  return TicketGitSync.of({
    getGitState,
    listGitStates: () => readGitStates(hasGit),
    syncGitStates,
    refreshDue,
    discoverDue
  })
})

export const layer = Layer.effect(TicketGitSync, make)
