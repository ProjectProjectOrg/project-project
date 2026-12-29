import type { GitStatesResponse, TicketBranchEntry } from "@pp/shared"

import type * as GitHub from "../github/GitHub"
import type * as ProjectGithub from "../github/ProjectGithub"
import type * as TicketIndex from "../tickets/TicketIndex"
import type { SyncStatus } from "./GitSyncSchedule"
import { stackLayerStates } from "./stackLayerStates"
import type { TicketLoad } from "./syncSchedule"

export type StackedTicketEntry = TicketIndex.TicketGitEntry &
  Readonly<{
    stack: ReadonlyArray<TicketBranchEntry>
  }>

export type LinkedBranches = Readonly<{
  id: string
  branch: string | null
  stack: ReadonlyArray<TicketBranchEntry>
}>

export const snapshotKey = (repositoryId: string, number: number) =>
  `${repositoryId}#${number}`

export const pullRequestNumbers = (ticket: StackedTicketEntry) =>
  [ticket.pr, ...ticket.stack.map((layer) => layer.pr)].filter(
    (pr): pr is number => pr !== null && pr !== undefined
  )

const awaitingGitHub = (
  state: "open" | "closed" | "merged" | null | undefined,
  landed: boolean
) => state === "open" || (state === "merged" && !landed)

export const settled = (ticket: StackedTicketEntry, snapshotMerged: boolean) =>
  snapshotMerged &&
  ticket.prState === "merged" &&
  ticket.lastTransitionedPr === ticket.pr &&
  ticket.stack.every(
    (layer) => layer.prState === "merged" && layer.landed === true
  )

export const ticketLoad = (ticket: StackedTicketEntry) => {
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

export const stacksOf = (
  tickets: Iterable<LinkedBranches>,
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

export const mergeGitStates = (results: ReadonlyArray<GitStatesResponse>) => {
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

export const mergeBasesAwaitingLanding = (ticket: StackedTicketEntry) => [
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

export const unavailable = (ticket: StackedTicketEntry) => ({
  ticketId: ticket.id,
  load: ticket.branch === null ? ("settled" as const) : ("branch" as const),
  changed: false,
  failed: false,
  retryAt: null
})

export const statusOnly = (status: SyncStatus) =>
  ({ states: {}, transitioned: [], ...status }) satisfies GitStatesResponse
