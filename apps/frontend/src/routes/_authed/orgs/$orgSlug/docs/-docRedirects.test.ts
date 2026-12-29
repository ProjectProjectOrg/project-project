import { createMemoryHistory, createRouter } from "@tanstack/react-router"
import * as Registry from "effect/reactivity/AtomRegistry"
import { afterAll, beforeEach, expect, it, vi } from "vitest"

import { stubFetch } from "@/api/testFetch"
import { parseSearch, stringifySearch } from "@/lib/searchParams"
import { routeTree } from "@/routeTree.gen"

const fetchStub = stubFetch()

beforeEach(() =>
  fetchStub.set(async (input) => {
    const { pathname } = new URL(
      input instanceof Request ? input.url : String(input),
      "http://localhost"
    )
    return pathname === "/api/orgs/acme/docs/handbook"
      ? Response.json({
          id: "handbook",
          parentId: null,
          title: "Handbook",
          updatedAt: null,
          pinned: false,
          space: { kind: "project", projectSlug: "web" },
          canWrite: true,
          content: "",
          createdBy: null,
          createdAt: null
        })
      : new Response(null, { status: 500 })
  })
)

afterAll(() => vi.unstubAllGlobals())

const landing = async (from: string) => {
  const registry = Registry.make()
  const router = createRouter({
    routeTree,
    isServer: false,
    origin: "http://localhost",
    context: { registry },
    history: createMemoryHistory({ initialEntries: [from] }),
    parseSearch,
    stringifySearch
  })
  try {
    await router.load()
    await vi.waitUntil(
      () =>
        !router.state.isLoading &&
        router.state.matches.every(({ status }) => status === "success")
    )
    return router.state.location.href
  } finally {
    registry.dispose()
  }
}

it("sends a project's old doc link to the doc, still in the project", async () => {
  expect(await landing("/orgs/acme/projects/web/docs/handbook#setup")).toBe(
    "/orgs/acme/docs/handbook?project=web#setup"
  )
})

it("drops a project the doc isn't in", async () => {
  expect(await landing("/orgs/acme/docs/handbook?project=api#setup")).toBe(
    "/orgs/acme/docs/handbook#setup"
  )
})
