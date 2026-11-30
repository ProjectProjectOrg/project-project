import * as DateTime from "effect/DateTime"
import * as Duration from "effect/Duration"

export type TicketLoad = "open_pull_request" | "branch" | "settled"

export const SYNC_PRIORITY = {
  user: 0,
  webhook: 1,
  activePullRequest: 2,
  quietPullRequest: 3,
  branch: 4
} as const

export type SyncPriority = (typeof SYNC_PRIORITY)[keyof typeof SYNC_PRIORITY]

export type TicketTiming = Readonly<{
  now: Date
  load: TicketLoad
  lastActivityAt: Date | null
  failures: number
  retryAt: Date | null
}>

export type DiscoveryTiming = Readonly<{
  now: Date
  webhooksArriving: boolean
  lastActivityAt: Date | null
  failures: number
  retryAt: Date | null
}>

const ACTIVE_WINDOW = Duration.minutes(30)
const MAX_BACKOFF = Duration.minutes(30)

const recentlyActive = (now: Date, lastActivityAt: Date | null) =>
  lastActivityAt !== null &&
  now.getTime() - lastActivityAt.getTime() < Duration.toMillis(ACTIVE_WINDOW)

const backoff = (failures: number) =>
  Duration.min(
    Duration.times(Duration.minutes(1), 2 ** (failures - 1)),
    MAX_BACKOFF
  )

const after = (
  timing: Readonly<{ now: Date; retryAt: Date | null }>,
  interval: Duration.Duration
) =>
  DateTime.toDate(
    DateTime.makeUnsafe(
      Math.max(
        timing.now.getTime() + Duration.toMillis(interval),
        timing.retryAt?.getTime() ?? 0
      )
    )
  )

const ticketInterval = (timing: TicketTiming) => {
  if (timing.failures > 0) return backoff(timing.failures)
  if (timing.load === "settled") return null
  if (timing.load === "branch") return Duration.minutes(30)
  return recentlyActive(timing.now, timing.lastActivityAt)
    ? Duration.minutes(1)
    : Duration.minutes(5)
}

export const nextTicketCheckAt = (timing: TicketTiming) => {
  const interval = ticketInterval(timing)
  return interval === null ? null : after(timing, interval)
}

export const ticketPriority = (
  timing: Pick<TicketTiming, "now" | "load" | "lastActivityAt">
) => {
  if (timing.load !== "open_pull_request") return SYNC_PRIORITY.branch
  return recentlyActive(timing.now, timing.lastActivityAt)
    ? SYNC_PRIORITY.activePullRequest
    : SYNC_PRIORITY.quietPullRequest
}

const discoveryInterval = (timing: DiscoveryTiming) => {
  if (timing.failures > 0) return backoff(timing.failures)
  if (timing.webhooksArriving) return Duration.hours(1)
  return recentlyActive(timing.now, timing.lastActivityAt)
    ? Duration.minutes(5)
    : Duration.minutes(30)
}

export const nextDiscoveryAt = (timing: DiscoveryTiming) =>
  after(timing, discoveryInterval(timing))
