// @vitest-environment jsdom
import { RegistryContext } from "@effect/atom-react"
import { act, cleanup, renderHook } from "@testing-library/react"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import { createElement, type PropsWithChildren } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { stubFetch } from "@/api/testFetch"
import {
  invalidateAfterImport,
  jiraMigration,
  jiraMigrationRequest,
  jiraOrgRequest
} from "@/features/jira/atoms/jiraMigration"

import { useJiraMigrationPolling } from "./useJiraMigrationPolling"

const migration = jiraMigration(jiraMigrationRequest("org", "migration"))
const invalidate = invalidateAfterImport(jiraOrgRequest("org"))

const fetchStub = stubFetch()

const spiedRegistry = () => {
  const registry = AtomRegistry.make()
  return {
    registry,
    refresh: vi.spyOn(registry, "refresh"),
    set: vi.spyOn(registry, "set")
  }
}
let spied = spiedRegistry()

const refreshes = () =>
  spied.refresh.mock.calls.filter(([atom]) => atom === migration)
const invalidations = () =>
  spied.set.mock.calls.filter(([atom]) => atom === invalidate)

const wrapper = ({ children }: PropsWithChildren) =>
  createElement(RegistryContext.Provider, { value: spied.registry }, children)

beforeEach(() => {
  spied = spiedRegistry()
  fetchStub.set(() => new Promise<Response>(() => {}))
})

afterEach(() => {
  cleanup()
  spied.registry.dispose()
  vi.useRealTimers()
})

describe("useJiraMigrationPolling", () => {
  it("refreshes active migrations while visible", () => {
    vi.useFakeTimers()
    const { unmount } = renderHook(
      () => useJiraMigrationPolling("org", "migration", "scanning"),
      { wrapper }
    )

    act(() => {
      vi.advanceTimersByTime(2_000)
    })
    expect(refreshes()).toHaveLength(1)

    unmount()
    act(() => {
      vi.advanceTimersByTime(2_000)
    })
    expect(refreshes()).toHaveLength(1)
  })

  it.each(["cancelled", "succeeded"] as const)(
    "does not poll a %s migration",
    (status) => {
      vi.useFakeTimers()
      renderHook(() => useJiraMigrationPolling("org", "migration", status), {
        wrapper
      })
      act(() => {
        vi.advanceTimersByTime(4_000)
      })
      expect(refreshes()).toEqual([])
    }
  )

  it("refreshes the project list when completion is observed", () => {
    const { rerender } = renderHook(
      ({ status }) => useJiraMigrationPolling("org", "migration", status),
      {
        wrapper,
        initialProps: { status: "migrating" as "migrating" | "succeeded" }
      }
    )
    expect(invalidations()).toEqual([])
    rerender({ status: "succeeded" })
    expect(invalidations()).toHaveLength(1)
  })

  it("does not refresh the project list when opening a finished import", () => {
    renderHook(() => useJiraMigrationPolling("org", "migration", "succeeded"), {
      wrapper
    })
    expect(invalidations()).toEqual([])
  })
})
