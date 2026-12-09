// @vitest-environment jsdom
import { RegistryContext } from "@effect/atom-react"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import * as Registry from "effect/reactivity/AtomRegistry"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { stubFetch } from "@/api/testFetch"
import type { CommandContext } from "@/features/command-menu/lib/commands"

import { useTicketCommandSearch } from "./useTicketCommandSearch"

const fetchStub = stubFetch()
const TEXT_SEARCH_SETTLED_MS = 200

type TextRequest = Readonly<{
  q: string
  signal: AbortSignal | null | undefined
  answer: (hits: ReadonlyArray<unknown>) => void
}>

const context = {
  orgSlug: "org",
  projectSlug: "project"
} as unknown as CommandContext

const hit = (id: string, title: string) => ({
  id,
  title,
  status: "todo",
  type: null,
  match: { where: "title" }
})

let registry = Registry.make()
let textRequests: Array<TextRequest> = []
let paths: Array<string> = []

beforeEach(() => {
  registry = Registry.make()
  textRequests = []
  paths = []
  fetchStub.set((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    paths.push(url.pathname)
    if (!url.pathname.endsWith("/tickets/text-search")) {
      return new Promise<Response>(() => {})
    }
    const signal = input instanceof Request ? input.signal : init?.signal
    return new Promise<Response>((resolve, reject) => {
      signal?.addEventListener("abort", () =>
        reject(new DOMException("aborted", "AbortError"))
      )
      textRequests.push({
        q: url.searchParams.get("q") ?? "",
        signal,
        answer: (hits) => resolve(Response.json(hits))
      })
    })
  })
})

afterEach(() => {
  cleanup()
  registry.dispose()
  vi.useRealTimers()
})

const wrapper = ({ children }: Readonly<{ children: ReactNode }>) => (
  <RegistryContext.Provider value={registry}>
    {children}
  </RegistryContext.Provider>
)

const render = (search: string) =>
  renderHook(
    ({ search }: Readonly<{ search: string }>) =>
      useTicketCommandSearch(context, search, false),
    { wrapper, initialProps: { search } }
  )

const requestFor = async (q: string) => {
  await waitFor(() =>
    expect(textRequests.map((request) => request.q)).toContain(q)
  )
  const request = textRequests.findLast((candidate) => candidate.q === q)
  if (request === undefined) throw new Error(`no request for ${q}`)
  return request
}

it("aborts a text search the user typed past", async () => {
  const { rerender } = render("gith")
  const abandoned = await requestFor("gith")

  rerender({ search: "github" })
  const current = await requestFor("github")

  await waitFor(() => expect(abandoned.signal?.aborted).toBe(true))
  expect(current.signal?.aborted).toBe(false)
})

it("shows a search finished while the menu is open again without asking", async () => {
  const { result, rerender } = render("github")
  ;(await requestFor("github")).answer([hit("PP-1", "GitHub sync")])
  await waitFor(() =>
    expect(result.current.found.map((target) => target.id)).toContain("PP-1")
  )

  rerender({ search: "github sync" })
  ;(await requestFor("github sync")).answer([hit("PP-2", "Sync")])
  await waitFor(() =>
    expect(result.current.found.map((target) => target.id)).toContain("PP-2")
  )

  const sent = textRequests.length
  vi.useFakeTimers({ shouldAdvanceTime: true })
  rerender({ search: "github" })
  act(() => {
    vi.advanceTimersByTime(TEXT_SEARCH_SETTLED_MS)
  })
  expect(result.current.found.map((target) => target.id)).toContain("PP-1")
  expect(textRequests).toHaveLength(sent)
})

it("asks for recent tickets once the menu opens, not while it prewarms", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  fetchStub.set((input) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    paths.push(url.pathname)
    return url.pathname.endsWith("/projects")
      ? Promise.resolve(Response.json([]))
      : new Promise<Response>(() => {})
  })
  const { rerender } = renderHook(
    ({ prewarm }: Readonly<{ prewarm: boolean }>) =>
      useTicketCommandSearch(context, "", prewarm),
    { wrapper, initialProps: { prewarm: true } }
  )
  await act(() => vi.advanceTimersByTimeAsync(50))
  expect(paths).toEqual([])

  rerender({ prewarm: false })
  await waitFor(() => expect(paths).toContain("/api/orgs/org/tickets/recent"))
})
