import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"

import {
  InstallationLimits,
  type BackgroundBudget
} from "../github/InstallationLimits"
import {
  GitSyncSchedule,
  type DiscoveryOutcome,
  type SyncStatus
} from "./GitSyncSchedule"
import { GitTicketSchedule, type TicketCheck } from "./GitTicketSchedule"
import type { SyncPriority } from "./syncSchedule"

export const gitSyncScheduleTestLayer = (
  requested: Array<string> = [],
  outcomes: Array<DiscoveryOutcome> = []
) => {
  const statuses = new Map<string, SyncStatus>()
  return Layer.succeed(GitSyncSchedule, {
    requestDiscovery: (projectIds) =>
      Effect.sync(() => {
        requested.push(...projectIds)
      }),
    due: () => Effect.succeed([]),
    recordDiscovery: (projectId, outcome) =>
      Effect.sync(() => {
        outcomes.push(outcome)
        statuses.set(projectId, outcome.status)
      }),
    recordFailure: () => Effect.void,
    recordStatus: (projectId, status) =>
      Effect.sync(() => {
        statuses.set(projectId, status)
      }),
    status: (projectId) => Effect.sync(() => statuses.get(projectId) ?? null)
  })
}

export type MarkedDue = Readonly<{
  projectId: string
  ticketIds: ReadonlyArray<string>
  priority: SyncPriority
}>

export type Postponed = Readonly<{
  projectId: string
  ticketIds: ReadonlyArray<string>
  until: Date
}>

export const gitTicketScheduleTestLayer = (
  marked: Array<MarkedDue> = [],
  checks: Array<TicketCheck> = [],
  postponed: Array<Postponed> = []
) =>
  Layer.succeed(GitTicketSchedule, {
    markDue: (projectId, ticketIds, priority) =>
      Effect.sync(() => {
        if (ticketIds.length > 0)
          marked.push({ projectId, ticketIds, priority })
      }),
    due: () => Effect.succeed([]),
    record: (_projectId, _startedAt, recorded) =>
      Effect.sync(() => {
        checks.push(...recorded)
      }),
    forget: () => Effect.void,
    postpone: (projectId, ticketIds, until) =>
      Effect.sync(() => {
        postponed.push({ projectId, ticketIds, until })
      })
  })

export const installationLimitsTestLayer = (
  budget:
    | BackgroundBudget
    | ((installationIds: ReadonlyArray<string>) => BackgroundBudget) = {
    allowed: true,
    retryAt: null
  },
  webhooksArriving = false
) =>
  Layer.succeed(InstallationLimits, {
    background: (installationIds) =>
      Effect.succeed(
        Predicate.isFunction(budget) ? budget(installationIds) : budget
      ),
    webhooksArriving: () => Effect.succeed(webhooksArriving)
  })
