import { describe, expect, it } from "vitest"

import { isoDate } from "../tickets/testing"
import { backgroundBudget } from "./InstallationLimits"

const now = isoDate("2026-04-01T12:00:00Z")
const reset = isoDate("2026-04-01T12:30:00Z")

describe("backgroundBudget", () => {
  it("allows background work while every installation is above the reserve", () => {
    expect(
      backgroundBudget(now, [{ limit: 5000, remaining: 1001, resetAt: reset }])
    ).toEqual({ allowed: true, retryAt: null })
  })

  it("keeps the last fifth of the budget for people until GitHub resets it", () => {
    expect(
      backgroundBudget(now, [
        { limit: 5000, remaining: 4000, resetAt: now },
        { limit: 5000, remaining: 1000, resetAt: reset }
      ])
    ).toEqual({ allowed: false, retryAt: reset })
  })

  it("treats a rate limit as an empty budget and forgets budgets past their reset", () => {
    expect(
      backgroundBudget(now, [{ limit: 0, remaining: 0, resetAt: reset }])
        .allowed
    ).toBe(false)
    expect(
      backgroundBudget(now, [
        { limit: 5000, remaining: 0, resetAt: isoDate("2026-04-01T11:59:00Z") }
      ]).allowed
    ).toBe(true)
  })
})
