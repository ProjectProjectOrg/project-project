import { Db } from "@pp/db"
import {
  organization,
  organizationGithubIntegration,
  organizationIntegration,
  projectGithubRepository,
  projectIndex,
  projectIntegrationLink
} from "@pp/db/schema"
import {
  ActivityActor,
  closingTicketIdsInText,
  resolveTicketId
} from "@pp/shared"
import type {
  GitHubPullRequestWebhookChange,
  GitHubBranchChange,
  GitHubCheckWebhookChange
} from "@pp/shared"
import { and, eq, sql as drizzleSql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

import {
  gitAutomationActivity,
  moveForDeletedBranch,
  withGitAutomation
} from "../git/automationMoves"
import * as GitSyncSchedule from "../git/GitSyncSchedule"
import * as GitTicketSchedule from "../git/GitTicketSchedule"
import * as ProjectGitAutomation from "../git/ProjectGitAutomation"
import {
  type PullRequestTicketPick,
  pullRequestTicketPicks,
  pullRequestTicketReferences
} from "../git/pullRequestReference"
import {
  planLayerPullRequest,
  planStackAttach,
  replaceLayer,
  type StackPullRequest
} from "../git/stack"
import {
  planPullRequestPatch,
  planPullRequestWebhookTicket,
  withPullRequestBase
} from "../git/statePlanner"
import { SYNC_PRIORITY } from "../git/syncSchedule"
import * as TicketBranchIndex from "../git/TicketBranchIndex"
import type * as Markdown from "../markdown/Markdown"
import * as TicketDocs from "../tickets/TicketDocs"
import * as TicketDocumentLock from "../tickets/ticketDocumentLock"
import * as TicketIndex from "../tickets/TicketIndex"
import type { TicketProject } from "../tickets/ticketProject"
import {
  mergedPullRequestsForRepository,
  reconcilePullRequestChange,
  rememberPullRequest
} from "./pullRequestReconciliation"
import * as PullRequestSnapshots from "./PullRequestSnapshots"

export class GitHubTicketEvents extends Context.Service<
  GitHubTicketEvents,
  Readonly<{
    pullRequestChanged: (
      change: GitHubPullRequestWebhookChange,
      deliveryId: string | null
    ) => Effect.Effect<void, Markdown.MarkdownError>
    branchDeleted: (
      change: GitHubBranchChange,
      deliveryId: string | null
    ) => Effect.Effect<void, Markdown.MarkdownError>
    checkStateChanged: (
      change: GitHubCheckWebhookChange,
      deliveryId: string | null
    ) => Effect.Effect<void>
    branchCreated: (
      change: GitHubBranchChange,
      deliveryId: string | null
    ) => Effect.Effect<void>
  }>
>()("@pp/server-core/github/GitHubTicketEvents") {}

export type PullRequestWebhookMatch = TicketBranchIndex.BranchRepository &
  Readonly<{
    orgSlug: string
    organizationId: string
    projectId: string
    slug: string
    ticketId: string
    branch: string
  }>

type PullRequestWebhookDeps = Readonly<{
  ticketDocs: TicketDocs.TicketDocs["Service"]
  ticketIndex: TicketIndex.TicketIndex["Service"]
  ticketBranchIndex: TicketBranchIndex.TicketBranchIndex["Service"]
  ticketDocumentLock: TicketDocumentLock.TicketDocumentLock["Service"]
  gitAutomation: ProjectGitAutomation.ProjectGitAutomation["Service"]
  claimPullRequest?: (
    change: GitHubPullRequestWebhookChange
  ) => Effect.Effect<boolean>
}>

type PullRequestWebhookPatch = Partial<
  Pick<
    TicketDocs.TicketDocument,
    | "repo"
    | "branch"
    | "pr"
    | "prState"
    | "prDraft"
    | "prBase"
    | "lastTransitionedPr"
    | "stack"
  >
>

const mergeLanded = (change: GitHubPullRequestWebhookChange) =>
  change.state === "merged" &&
  (change.landed ?? change.baseBranch === change.defaultBranch)

const stackPullRequest = (change: GitHubPullRequestWebhookChange) =>
  ({
    branch: change.branch,
    base: change.baseBranch,
    number: change.number,
    state: change.state,
    draft: change.draft,
    landed: mergeLanded(change)
  }) satisfies StackPullRequest

const writePullRequestWebhook = (
  deps: PullRequestWebhookDeps,
  match: PullRequestWebhookMatch,
  deliveryId: string | null,
  claim: GitHubPullRequestWebhookChange | null,
  patchFor: (
    ticket: TicketDocs.TicketDocument
  ) => Effect.Effect<PullRequestWebhookPatch | null>
) =>
  Effect.gen(function* () {
    if (
      claim !== null &&
      deps.claimPullRequest !== undefined &&
      !(yield* deps.claimPullRequest(claim))
    )
      return
    let changed = false
    const next = yield* deps.ticketDocs
      .update(
        match.orgSlug,
        match.slug,
        match.ticketId,
        (ticket) =>
          Effect.gen(function* () {
            if (
              ticket.branch !== null &&
              (ticket.repo === undefined
                ? !match.isDefault
                : ticket.repo !== match.repoId)
            ) {
              return ticket
            }
            const patch = yield* patchFor(ticket)
            if (!patch) return ticket
            changed = true
            return yield* withGitAutomation(
              deps.gitAutomation,
              match.projectId,
              ticket,
              { ...ticket, ...patch, updatedAt: yield* DateTime.nowAsDate }
            )
          }),
        (next) =>
          changed ? deps.ticketIndex.upsertTicket(match, next) : Effect.void,
        gitAutomationActivity
      )
      .pipe(
        Effect.provideService(ActivityActor, ActivityActor.system("github")),
        Effect.catchTag(["NotFound", "MalformedTicketDocument"], (error) =>
          Effect.logWarning("github pull_request ticket ignored").pipe(
            Effect.annotateLogs({ error }),
            Effect.as(null)
          )
        ),
        Effect.tapError((error) =>
          Effect.logWarning("github pull_request ticket write failed").pipe(
            Effect.annotateLogs({ error })
          )
        )
      )
    if (next === null || !changed) return
    yield* Effect.logInfo("github pull_request ticket updated").pipe(
      Effect.annotateLogs({
        branch: next.branch,
        pr: next.pr,
        prState: next.prState,
        status: next.status
      })
    )
  }).pipe(
    Effect.annotateLogs({
      module: "GitHubWebhooks",
      deliveryId,
      orgSlug: match.orgSlug,
      slug: match.slug,
      ticketId: match.ticketId
    })
  )

export const applyPullRequestWebhookToTicket = (
  deps: PullRequestWebhookDeps,
  match: PullRequestWebhookMatch,
  change: GitHubPullRequestWebhookChange,
  deliveryId: string | null
) =>
  deps.ticketDocumentLock.withTicketDocumentLock(
    match.orgSlug,
    match.slug,
    match.ticketId,
    writePullRequestWebhook(deps, match, deliveryId, change, (ticket) =>
      Effect.gen(function* () {
        if (ticket.branch !== match.branch) {
          yield* Effect.logDebug("github pull_request branch index stale").pipe(
            Effect.annotateLogs({
              indexedBranch: match.branch,
              ticketBranch: ticket.branch
            })
          )
          return null
        }
        if (ticket.pr !== null && change.number < ticket.pr) {
          yield* Effect.logDebug("github pull_request delivery stale").pipe(
            Effect.annotateLogs({
              ticketPr: ticket.pr,
              webhookPr: change.number
            })
          )
          return null
        }
        return withPullRequestBase(
          planPullRequestWebhookTicket(
            { ...ticket, prDraft: ticket.prDraft ?? false },
            { ...change, landed: mergeLanded(change) }
          ),
          ticket,
          { number: change.number, base: change.baseBranch }
        )
      })
    )
  )

export const applyPullRequestWebhookToLayer = (
  deps: PullRequestWebhookDeps,
  match: PullRequestWebhookMatch,
  change: GitHubPullRequestWebhookChange,
  deliveryId: string | null
) =>
  deps.ticketDocumentLock.withTicketDocumentLock(
    match.orgSlug,
    match.slug,
    match.ticketId,
    writePullRequestWebhook(deps, match, deliveryId, change, (ticket) => {
      const layer = ticket.stack?.find(
        (candidate) => candidate.branch === match.branch
      )
      if (layer === undefined) {
        return Effect.logDebug("github pull_request stack index stale").pipe(
          Effect.annotateLogs({ branch: match.branch }),
          Effect.as(null)
        )
      }
      const next = planLayerPullRequest(layer, stackPullRequest(change))
      return Effect.succeed(
        next === null ? null : { stack: replaceLayer(ticket.stack, next) }
      )
    })
  )

const landAwaitingMerge = (
  deps: PullRequestWebhookDeps,
  match: PullRequestWebhookMatch & Readonly<{ stacked: boolean }>,
  deliveryId: string | null,
  base: Readonly<{ branch: string; mergedAt: Date }>,
  mergedAtByPr: ReadonlyMap<number, Date>
) =>
  Effect.gen(function* () {
    let landedAt: Date | null = null
    yield* deps.ticketDocumentLock.withTicketDocumentLock(
      match.orgSlug,
      match.slug,
      match.ticketId,
      writePullRequestWebhook(deps, match, deliveryId, null, (ticket) => {
        if (match.stacked) {
          const layer = ticket.stack?.find(
            (candidate) => candidate.branch === match.branch
          )
          const mergedAt =
            layer?.pr === undefined ? undefined : mergedAtByPr.get(layer.pr)
          if (
            layer?.base !== base.branch ||
            layer.prState !== "merged" ||
            layer.landed === true ||
            mergedAt === undefined ||
            mergedAt >= base.mergedAt
          )
            return Effect.succeed(null)
          landedAt = mergedAt
          return Effect.succeed({
            stack: replaceLayer(ticket.stack, { ...layer, landed: true })
          })
        }
        const mergedAt =
          ticket.pr === null ? undefined : mergedAtByPr.get(ticket.pr)
        if (
          ticket.branch !== match.branch ||
          ticket.prBase !== base.branch ||
          ticket.prState !== "merged" ||
          ticket.pr === null ||
          ticket.lastTransitionedPr === ticket.pr ||
          mergedAt === undefined ||
          mergedAt >= base.mergedAt
        )
          return Effect.succeed(null)
        landedAt = mergedAt
        return Effect.succeed({ lastTransitionedPr: ticket.pr })
      })
    )
    return landedAt
  })

export const landMergesInto = Effect.fn("GitHubWebhooks.landMergesInto")(
  function* (
    deps: PullRequestWebhookDeps,
    projectId: string,
    repository: TicketBranchIndex.BranchRepository,
    branch: string,
    deliveryId: string | null,
    mergedAt: Date | null,
    mergedAtByPr: ReadonlyMap<number, Date>
  ) {
    if (mergedAt === null) return
    const visited = new Set([branch])
    let frontier: ReadonlyArray<Readonly<{ branch: string; mergedAt: Date }>> =
      [{ branch, mergedAt }]
    while (frontier.length > 0) {
      const next: Array<Readonly<{ branch: string; mergedAt: Date }>> = []
      for (const base of frontier) {
        const waiting = yield* deps.ticketBranchIndex.findMergesAwaiting(
          projectId,
          repository,
          base.branch
        )
        for (const match of waiting) {
          if (visited.has(match.branch)) continue
          const landedAt = yield* landAwaitingMerge(
            deps,
            { ...match, ...repository },
            deliveryId,
            base,
            mergedAtByPr
          ).pipe(Effect.annotateLogs({ landedVia: base.branch }))
          if (landedAt === null) continue
          visited.add(match.branch)
          next.push({ branch: match.branch, mergedAt: landedAt })
        }
      }
      frontier = next
    }
  }
)

type PullRequestLinkSkip =
  | "closed"
  | "default_branch"
  | "no_reference"
  | "no_single_ticket"
  | "branch_attached"
  | "ticket_not_linkable"

export const linkPullRequestWebhookToTicket = Effect.fn(
  "GitHubWebhooks.linkPullRequestWebhookToTicket"
)(function* (
  deps: PullRequestWebhookDeps,
  project: TicketProject,
  change: GitHubPullRequestWebhookChange,
  deliveryId: string | null,
  isDefaultRepository = true,
  linkedTicketIds: ReadonlySet<string> = new Set()
) {
  const logSkipped = (
    reason: PullRequestLinkSkip,
    extra: Readonly<{
      ticketId?: string
      mentioned?: ReadonlyArray<string>
    }> = {}
  ) =>
    Effect.logDebug("github pull_request ticket not linked").pipe(
      Effect.annotateLogs({
        module: "GitHubWebhooks",
        deliveryId,
        orgSlug: project.orgSlug,
        slug: project.slug,
        branch: change.branch,
        pr: change.number,
        reason,
        ...extra
      })
    )
  if (change.state === "closed") {
    yield* logSkipped("closed")
    return
  }
  if (change.branch === change.defaultBranch) {
    yield* logSkipped("default_branch")
    return
  }
  const branchLinked = linkedTicketIds.size > 0
  if (branchLinked && closingTicketIdsInText(change.body).size === 0) return
  const keys = yield* deps.ticketIndex.projectKeys(project)
  const references = pullRequestTicketReferences(change, (id) =>
    resolveTicketId(keys, id)
  )
  const mentioned = references.flatMap(({ ticketIds }) => [...ticketIds])
  if (mentioned.length === 0) {
    yield* logSkipped("no_reference")
    return
  }
  const picks = pullRequestTicketPicks(
    references,
    yield* deps.ticketIndex.existingIds(project, mentioned)
  ).filter(
    ({ ticketId, source }) =>
      !linkedTicketIds.has(ticketId) && (source === "body" || !branchLinked)
  )
  if (picks.length === 0) {
    yield* logSkipped("no_single_ticket", { mentioned })
    return
  }
  const linkPick = ({ ticketId, source }: PullRequestTicketPick) =>
    Effect.gen(function* () {
      const match = {
        ...project,
        ticketId,
        branch: change.branch,
        repoId: change.repositoryId,
        isDefault: isDefaultRepository
      }
      yield* deps.ticketDocumentLock.withTicketDocumentLock(
        project.orgSlug,
        project.slug,
        ticketId,
        deps.ticketDocumentLock.withRepositoryBranchLock(
          change.repositoryId,
          Effect.gen(function* () {
            if (
              source !== "body" &&
              (yield* deps.ticketBranchIndex.isRepositoryBranchAttached(
                change.repositoryId,
                change.branch
              ))
            ) {
              yield* logSkipped("branch_attached", { ticketId })
              return
            }
            yield* writePullRequestWebhook(
              deps,
              match,
              deliveryId,
              change,
              (ticket) => {
                const notLinkable = logSkipped("ticket_not_linkable", {
                  ticketId
                }).pipe(Effect.as(null))
                if (ticket.archivedAt !== null) return notLinkable
                if (ticket.branch !== null) {
                  if (
                    ticket.repo === undefined
                      ? !isDefaultRepository
                      : ticket.repo !== change.repositoryId
                  ) {
                    return notLinkable
                  }
                  const layer = planStackAttach(
                    ticket,
                    stackPullRequest(change),
                    source === "branch"
                  )
                  return layer === null
                    ? notLinkable
                    : Effect.succeed({
                        stack: [...(ticket.stack ?? []), layer]
                      })
                }
                if (
                  ticket.branchAutoLinkDisabled === true ||
                  (ticket.ignoredBranches ?? []).includes(change.branch)
                ) {
                  return notLinkable
                }
                return Effect.succeed({
                  repo: change.repositoryId,
                  branch: change.branch,
                  prBase: change.baseBranch,
                  ...planPullRequestPatch(
                    {
                      ...ticket,
                      branch: change.branch,
                      pr: null,
                      prState: null,
                      prDraft: false,
                      lastTransitionedPr: null
                    },
                    { ...change, landed: mergeLanded(change) }
                  )
                })
              }
            ).pipe(Effect.annotateLogs({ linkedFrom: source }))
          })
        )
      )
    })
  yield* Effect.forEach(picks, linkPick, { concurrency: 1, discard: true })
})

const make = Effect.gen(function* () {
  const db = yield* Db
  const ticketDocs = yield* TicketDocs.TicketDocs
  const ticketIndex = yield* TicketIndex.TicketIndex
  const ticketBranchIndex = yield* TicketBranchIndex.TicketBranchIndex
  const ticketDocumentLock = yield* TicketDocumentLock.TicketDocumentLock
  const gitAutomation = yield* ProjectGitAutomation.ProjectGitAutomation
  const pullRequestSnapshots = yield* PullRequestSnapshots.PullRequestSnapshots
  const syncSchedule = yield* GitSyncSchedule.GitSyncSchedule
  const ticketSchedule = yield* GitTicketSchedule.GitTicketSchedule
  const earlierLink = alias(projectIntegrationLink, "earlier_link")
  const activeProjectLinksForRepository = Effect.fn(
    "GitHubWebhooks.activeProjectLinksForRepository"
  )(function* (
    change: Readonly<{
      installationId: string
      repositoryId: string
    }>
  ) {
    return yield* db
      .select({
        id: projectIntegrationLink.id,
        projectId: projectIntegrationLink.projectId,
        slug: projectIndex.slug,
        organizationId: projectIndex.organizationId,
        orgSlug: organization.slug,
        defaultBranch: projectGithubRepository.defaultBranch,
        repoId: projectGithubRepository.repoId,
        isDefault: drizzleSql<boolean>`not exists (${db
          .select({ id: earlierLink.id })
          .from(earlierLink)
          .where(
            and(
              eq(earlierLink.projectId, projectIntegrationLink.projectId),
              eq(earlierLink.provider, "github"),
              eq(earlierLink.status, "active"),
              drizzleSql`(${earlierLink.connectedAt}, ${earlierLink.id}) < (${projectIntegrationLink.connectedAt}, ${projectIntegrationLink.id})`
            )
          )})`
      })
      .from(projectGithubRepository)
      .innerJoin(
        projectIntegrationLink,
        eq(
          projectIntegrationLink.id,
          projectGithubRepository.projectIntegrationLinkId
        )
      )
      .innerJoin(
        projectIndex,
        eq(projectIndex.id, projectIntegrationLink.projectId)
      )
      .innerJoin(organization, eq(organization.id, projectIndex.organizationId))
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
          eq(
            organizationGithubIntegration.installationId,
            change.installationId
          ),
          eq(projectGithubRepository.repoId, change.repositoryId),
          eq(organizationIntegration.status, "active"),
          eq(projectIntegrationLink.status, "active"),
          eq(projectGithubRepository.status, "active")
        )
      )
      .pipe(Effect.orDie)
  })

  const markBranchDue = Effect.fn("GitHubWebhooks.markBranchDue")(function* (
    link: Readonly<{ projectId: string }> & TicketBranchIndex.BranchRepository,
    branch: string
  ) {
    const [owners, stacked] = yield* Effect.all(
      [
        ticketBranchIndex.findTicketsByBranch(link.projectId, link, branch),
        ticketBranchIndex.findStackLayers(link.projectId, link, branch)
      ],
      { concurrency: 2 }
    )
    const ticketIds = [
      ...new Set([...owners, ...stacked].map((match) => match.ticketId))
    ]
    yield* ticketSchedule.markDue(
      link.projectId,
      ticketIds,
      SYNC_PRIORITY.webhook
    )
    return ticketIds
  })

  const pullRequestChanged = Effect.fn("GitHubWebhooks.pullRequestChanged")(
    function* (
      change: GitHubPullRequestWebhookChange,
      deliveryId: string | null
    ) {
      const links = yield* activeProjectLinksForRepository(change)
      if (links.length === 0) {
        yield* Effect.logDebug("github pull_request repository unknown").pipe(
          Effect.annotateLogs({
            module: "GitHubWebhooks",
            deliveryId,
            installationId: change.installationId,
            repositoryId: change.repositoryId
          })
        )
        return
      }
      if (!(yield* rememberPullRequest(db, change))) return
      yield* pullRequestSnapshots.record([
        {
          repositoryId: change.repositoryId,
          number: change.number,
          branch: change.branch,
          base: change.baseBranch,
          state: change.state,
          draft: change.draft,
          title: change.title,
          mergedAt: change.mergedAt ?? null,
          checks: null,
          observedAt: change.updatedAt ?? (yield* DateTime.nowAsDate)
        }
      ])
      const merged =
        change.state === "merged"
          ? yield* mergedPullRequestsForRepository(db, change.repositoryId)
          : []
      const mergedAtByPr = new Map(
        merged.flatMap((pr) =>
          pr.mergedAt === null ? [] : [[pr.number, pr.mergedAt] as const]
        )
      )
      yield* Effect.forEach(
        links,
        (link) =>
          Effect.gen(function* () {
            const linkChange = reconcilePullRequestChange(
              change,
              link.defaultBranch,
              merged
            )
            const deps = {
              ticketDocs,
              ticketIndex,
              ticketBranchIndex,
              ticketDocumentLock,
              gitAutomation,
              claimPullRequest: (update: GitHubPullRequestWebhookChange) =>
                rememberPullRequest(db, update)
            }
            const [owners, stacked] = yield* Effect.all(
              [
                ticketBranchIndex.findTicketsByBranch(
                  link.projectId,
                  link,
                  change.branch
                ),
                ticketBranchIndex.findStackLayers(
                  link.projectId,
                  link,
                  change.branch
                )
              ],
              { concurrency: 2 }
            )
            const unknownBranch = owners.length === 0 && stacked.length === 0
            yield* linkPullRequestWebhookToTicket(
              deps,
              link,
              linkChange,
              deliveryId,
              link.isDefault,
              new Set([...owners, ...stacked].map(({ ticketId }) => ticketId))
            ).pipe(
              Effect.annotateLogs({
                installationId: change.installationId,
                repositoryId: change.repositoryId,
                projectIntegrationLinkId: link.id
              })
            )
            yield* Effect.forEach(
              owners,
              (match) =>
                applyPullRequestWebhookToTicket(
                  deps,
                  { ...match, repoId: link.repoId, isDefault: link.isDefault },
                  linkChange,
                  deliveryId
                ),
              { concurrency: 1, discard: true }
            )
            yield* Effect.forEach(
              stacked,
              (match) =>
                applyPullRequestWebhookToLayer(
                  deps,
                  { ...match, repoId: link.repoId, isDefault: link.isDefault },
                  linkChange,
                  deliveryId
                ),
              { concurrency: 1, discard: true }
            )
            if (mergeLanded(linkChange)) {
              yield* landMergesInto(
                deps,
                link.projectId,
                link,
                change.branch,
                deliveryId,
                change.mergedAt ?? null,
                mergedAtByPr
              )
            }
            yield* markBranchDue(link, change.branch)
            if (unknownBranch && change.state === "open") {
              yield* syncSchedule.requestDiscovery([link.projectId])
            }
          }),
        { concurrency: 1 }
      )
    }
  )

  const branchDeleted = Effect.fn("GitHubWebhooks.branchDeleted")(function* (
    change: GitHubBranchChange,
    deliveryId: string | null
  ) {
    const links = yield* activeProjectLinksForRepository(change)
    if (links.length === 0) {
      yield* Effect.logDebug("github delete repository unknown").pipe(
        Effect.annotateLogs({
          module: "GitHubWebhooks",
          deliveryId,
          installationId: change.installationId,
          repositoryId: change.repositoryId
        })
      )
      return
    }
    const now = yield* DateTime.nowAsDate
    yield* Effect.forEach(
      links,
      (link) =>
        Effect.gen(function* () {
          const matches = yield* ticketBranchIndex.findTicketsByBranch(
            link.projectId,
            link,
            change.branch
          )
          const pending = yield* Effect.filter(
            matches,
            (match) =>
              Effect.map(
                ticketBranchIndex.getBranchDeletedAt(match, match.ticketId),
                (deletedAt) => deletedAt === null
              ),
            { concurrency: 8 }
          )
          yield* Effect.forEach(
            pending,
            (match) =>
              moveForDeletedBranch(
                {
                  ticketDocs,
                  ticketIndex,
                  ticketDocumentLock,
                  gitAutomation
                },
                { ...match, repoId: link.repoId, isDefault: link.isDefault }
              ),
            { concurrency: 1, discard: true }
          )
          yield* ticketBranchIndex.markBranchStale(
            link.projectId,
            link,
            change.branch,
            now
          )
        }),
      { concurrency: 1, discard: true }
    )
  })

  const checkStateChanged = Effect.fn("GitHubWebhooks.checkStateChanged")(
    function* (change: GitHubCheckWebhookChange, deliveryId: string | null) {
      const links = yield* activeProjectLinksForRepository(change)
      if (links.length === 0) {
        yield* Effect.logDebug("github check repository unknown").pipe(
          Effect.annotateLogs({
            module: "GitHubWebhooks",
            deliveryId,
            installationId: change.installationId,
            repositoryId: change.repositoryId
          })
        )
        return
      }
      yield* Effect.forEach(
        links,
        (link) =>
          markBranchDue(link, change.branch).pipe(
            Effect.flatMap((ticketIds) =>
              Effect.logDebug(
                ticketIds.length === 0
                  ? "github check branch unknown"
                  : "github check made tickets due"
              ).pipe(
                Effect.annotateLogs({
                  module: "GitHubWebhooks",
                  deliveryId,
                  installationId: change.installationId,
                  repositoryId: change.repositoryId,
                  branch: change.branch,
                  projectIntegrationLinkId: link.id,
                  ticketIds
                })
              )
            )
          ),
        { concurrency: 1, discard: true }
      )
    }
  )

  const branchCreated = Effect.fn("GitHubWebhooks.branchCreated")(function* (
    change: GitHubBranchChange,
    _deliveryId: string | null
  ) {
    const links = yield* activeProjectLinksForRepository(change)
    yield* Effect.forEach(links, (link) => markBranchDue(link, change.branch), {
      concurrency: 1,
      discard: true
    })
    yield* syncSchedule.requestDiscovery(links.map((link) => link.projectId))
  })

  return GitHubTicketEvents.of({
    pullRequestChanged,
    branchDeleted,
    checkStateChanged,
    branchCreated
  })
})

export const layer = Layer.effect(GitHubTicketEvents, make)
