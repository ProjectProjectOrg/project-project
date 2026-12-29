// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useTicketSearch } from "./search"

type SearchProps = Readonly<{ query?: string }>

const initialProps: SearchProps = { query: "ticket" }

describe("ticket search draft", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("searches from the first character and drops a blank draft", () => {
    const commit = vi.fn<Parameters<typeof useTicketSearch>[1]>()
    const { result, rerender } = renderHook(
      ({ query }: SearchProps) => useTicketSearch(query, commit),
      { initialProps }
    )
    act(() => result.current.change("4"))
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(commit).toHaveBeenLastCalledWith("4")
    rerender({ query: "4" })
    act(() => result.current.change(" "))
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(commit).toHaveBeenLastCalledWith(undefined)
    rerender({ query: undefined })
    expect(result.current.draft).toBe(" ")
  })

  it("restores navigation's query and ignores a queued search from the old location", () => {
    const commit = vi.fn<Parameters<typeof useTicketSearch>[1]>()
    const { result, rerender } = renderHook(
      ({ query }: SearchProps) => useTicketSearch(query, commit),
      { initialProps }
    )
    act(() => result.current.change("pending draft"))
    rerender({ query: "previous search" })
    expect(result.current.draft).toBe("previous search")
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(commit).not.toHaveBeenCalled()
  })

  it("discards pending typing when the scope changes with the same URL query", () => {
    const commit = vi.fn<Parameters<typeof useTicketSearch>[1]>()
    const { result, rerender } = renderHook(
      ({ scope }: Readonly<{ scope: string }>) =>
        useTicketSearch(undefined, commit, scope),
      { initialProps: { scope: "backlog" } }
    )
    act(() => result.current.change("unfinished search"))
    rerender({ scope: "G-5" })
    expect(result.current.draft).toBe("")
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(commit).not.toHaveBeenCalled()
  })

  it("commits the latest draft once on blur", () => {
    const commit = vi.fn<Parameters<typeof useTicketSearch>[1]>()
    const { result } = renderHook(() => useTicketSearch(undefined, commit))
    act(() => result.current.change("first"))
    act(() => result.current.change("latest"))
    act(() => result.current.flush())
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(commit).toHaveBeenCalledExactlyOnceWith("latest")
  })

  it("clears immediately and cancels pending typing", () => {
    const commit = vi.fn<Parameters<typeof useTicketSearch>[1]>()
    const { result, rerender } = renderHook(
      ({ query }: SearchProps) => useTicketSearch(query, commit),
      { initialProps }
    )
    act(() => result.current.change("queued"))
    act(() => result.current.clear())
    rerender({ query: undefined })
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(result.current.draft).toBe("")
    expect(commit).toHaveBeenCalledExactlyOnceWith(undefined)
  })
})
