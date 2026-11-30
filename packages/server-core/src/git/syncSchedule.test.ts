import { describe, expect, it } from "vitest"

import { isoDate } from "../tickets/testing"
import {
  nextDiscoveryAt,
  nextTicketCheckAt,
  SYNC_PRIORITY,
  ticketPriority,
  type DiscoveryTiming,
  type TicketTiming
} from "./syncSchedule"

const now = isoDate("2026-04-01T12:00:00Z")
const anHourAgo = isoDate("2026-04-01T11:00:00Z")

const ticket = (overrides: Partial<TicketTiming>) =>
  ({
    now,
    load: "open_pull_request",
    lastActivityAt: now,
    failures: 0,
    retryAt: null,
    ...overrides
  }) satisfies TicketTiming

const discovery = (overrides: Partial<DiscoveryTiming>) =>
  ({
    now,
    webhooksArriving: false,
    lastActivityAt: now,
    failures: 0,
    retryAt: null,
    ...overrides
  }) satisfies DiscoveryTiming

const minutesFromNow = (date: Date | null) =>
  date === null ? null : (date.getTime() - now.getTime()) / 60_000

describe("nextTicketCheckAt", () => {
  it("checks a recently active pull request every minute and a quiet one every five", () => {
    expect(minutesFromNow(nextTicketCheckAt(ticket({})))).toBe(1)
    expect(
      minutesFromNow(nextTicketCheckAt(ticket({ lastActivityAt: anHourAgo })))
    ).toBe(5)
  })

  it("checks a branch without a pull request every half hour", () => {
    expect(minutesFromNow(nextTicketCheckAt(ticket({ load: "branch" })))).toBe(
      30
    )
  })

  it("stops checking a settled ticket until something makes it due", () => {
    expect(nextTicketCheckAt(ticket({ load: "settled" }))).toBeNull()
  })

  it("doubles the wait after each failure up to half an hour", () => {
    expect(minutesFromNow(nextTicketCheckAt(ticket({ failures: 1 })))).toBe(1)
    expect(minutesFromNow(nextTicketCheckAt(ticket({ failures: 3 })))).toBe(4)
    expect(minutesFromNow(nextTicketCheckAt(ticket({ failures: 10 })))).toBe(30)
  })

  it("waits for GitHub's rate limit reset", () => {
    expect(
      minutesFromNow(
        nextTicketCheckAt(
          ticket({ failures: 1, retryAt: isoDate("2026-04-01T12:20:00Z") })
        )
      )
    ).toBe(20)
  })
})

describe("ticketPriority", () => {
  it("puts active pull requests before quiet ones and branches last", () => {
    expect(ticketPriority(ticket({}))).toBe(SYNC_PRIORITY.activePullRequest)
    expect(ticketPriority(ticket({ lastActivityAt: anHourAgo }))).toBe(
      SYNC_PRIORITY.quietPullRequest
    )
    expect(ticketPriority(ticket({ load: "branch" }))).toBe(
      SYNC_PRIORITY.branch
    )
  })
})

describe("nextDiscoveryAt", () => {
  it("discovers hourly as a safety net while webhooks arrive", () => {
    expect(
      minutesFromNow(nextDiscoveryAt(discovery({ webhooksArriving: true })))
    ).toBe(60)
  })

  it("discovers every five minutes after activity without webhooks, else every half hour", () => {
    expect(minutesFromNow(nextDiscoveryAt(discovery({})))).toBe(5)
    expect(
      minutesFromNow(nextDiscoveryAt(discovery({ lastActivityAt: anHourAgo })))
    ).toBe(30)
  })

  it("backs off after failures and waits for a rate limit reset", () => {
    expect(minutesFromNow(nextDiscoveryAt(discovery({ failures: 2 })))).toBe(2)
    expect(
      minutesFromNow(
        nextDiscoveryAt(
          discovery({ failures: 1, retryAt: isoDate("2026-04-01T12:40:00Z") })
        )
      )
    ).toBe(40)
  })
})
