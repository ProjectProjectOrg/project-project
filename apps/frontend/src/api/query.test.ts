import { NotFound, Tag, TagColor, TagName } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Reactivity from "effect/reactivity/Reactivity"
import * as Schema from "effect/Schema"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from "vitest"

import { tagsFor, tagsRequest, updateTag } from "@/features/tags/atoms/tags"

import { Api } from "./Api"
import { Keys, projectScope } from "./keys"
import { query } from "./query"
import { stubFetch, type FetchHandler } from "./testFetch"
import { fireMutation, viewMutation } from "./viewMutation"

const encode = Schema.encodeSync(Tag)
const before = Schema.decodeSync(TagName)("before")
const after = Schema.decodeSync(TagName)("after")
const tag = {
  name: before,
  color: Schema.decodeSync(TagColor)("#7c3aed"),
  createdBy: "user-1",
  createdAt: DateTime.toDate(DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"))
} satisfies Tag

const fetchStub = stubFetch()
const tab = new EventTarget()
const visibility = { visibilityState: "visible" }

beforeAll(() => {
  vi.stubGlobal("window", tab)
  vi.stubGlobal("document", visibility)
})

const start = DateTime.toEpochMillis(
  DateTime.makeUnsafe("2026-10-30T12:00:00.000Z")
)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(start)
})

afterEach(() => {
  vi.useRealTimers()
})

const elapse = (ms: number) => vi.setSystemTime(start + ms)

const returnToTab = () => tab.dispatchEvent(new Event("visibilitychange"))

const tagsSource = (slug: string) => {
  const request = {
    params: { orgSlug: "acme", slug },
    reactivityKeys: [Keys.tags(projectScope("acme", slug))]
  }
  return Api.query("tags", "list", {
    ...request,
    timeToLive: "30 minutes",
    serializationKey: JSON.stringify(request)
  })
}

const invalidateTags = (
  registry: AtomRegistry.AtomRegistry,
  ...slugs: ReadonlyArray<string>
) =>
  fireMutation(
    registry,
    Api.runtime.fn(() =>
      Reactivity.invalidate(
        slugs.map((slug) => Keys.tags(projectScope("acme", slug)))
      )
    ),
    undefined
  )

const serving = (tags: () => ReadonlyArray<Tag>) => {
  const gets = vi.fn<FetchHandler>(() =>
    Promise.resolve(Response.json(tags().map((t) => encode(t))))
  )
  return gets
}

const sharedTags = () =>
  query("tags", "list", { params: { orgSlug: "acme", slug: "shared" } })

describe("query revalidation", () => {
  it("shares one revalidating atom between equal requests", () => {
    expect(sharedTags()).toBe(sharedTags())
  })

  it("refetches a stale open view when the tab becomes visible", async () => {
    const gets = serving(() => [tag])
    fetchStub.set(gets)
    const registry = AtomRegistry.make()
    const view = tagsFor(tagsRequest("acme", "focus"))
    registry.mount(view)
    try {
      await vi.waitFor(() =>
        expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
      )
      elapse(31_000)
      returnToTab()
      await vi.waitFor(() => expect(gets).toHaveBeenCalledTimes(2))
    } finally {
      registry.dispose()
    }
  })

  it("leaves fresh data alone when the tab becomes visible", async () => {
    const gets = serving(() => [tag])
    fetchStub.set(gets)
    const registry = AtomRegistry.make()
    const view = tagsFor(tagsRequest("acme", "fresh"))
    registry.mount(view)
    try {
      await vi.waitFor(() =>
        expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
      )
      returnToTab()
      expect(gets).toHaveBeenCalledTimes(1)
    } finally {
      registry.dispose()
    }
  })

  it("keeps loaded data when a background refetch can't reach the server", async () => {
    let offline = false
    const gets = vi.fn<FetchHandler>(() =>
      offline
        ? Promise.reject(new TypeError("Failed to fetch"))
        : Promise.resolve(Response.json([encode(tag)]))
    )
    fetchStub.set(gets)
    const registry = AtomRegistry.make()
    const view = tagsFor(tagsRequest("acme", "offline"))
    registry.mount(view)
    try {
      await vi.waitFor(() =>
        expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
      )
      offline = true
      elapse(31_000)
      returnToTab()
      await vi.waitFor(() =>
        expect(registry.get(tagsSource("offline"))).toMatchObject({
          _tag: "Failure",
          waiting: false
        })
      )
      expect(gets).toHaveBeenCalledTimes(2)
      const shown = registry.get(view)
      if (!AsyncResult.isSuccess(shown)) throw new Error("lost the view")
      expect(shown.value.map((t) => t.name)).toEqual([before])
    } finally {
      registry.dispose()
    }
  })

  it("surfaces a typed error from a background refetch", async () => {
    let gone = false
    const gets = vi.fn<FetchHandler>(() =>
      Promise.resolve(
        gone
          ? Response.json(new NotFound(), { status: 404 })
          : Response.json([encode(tag)])
      )
    )
    fetchStub.set(gets)
    const registry = AtomRegistry.make()
    const view = tagsFor(tagsRequest("acme", "gone"))
    registry.mount(view)
    try {
      await vi.waitFor(() =>
        expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
      )
      gone = true
      elapse(31_000)
      returnToTab()
      await vi.waitFor(() =>
        expect(registry.get(view)).toMatchObject({
          _tag: "Failure",
          waiting: false
        })
      )
    } finally {
      registry.dispose()
    }
  })

  it("surfaces a server error from a background refetch", async () => {
    let broken = false
    const gets = vi.fn<FetchHandler>(() =>
      Promise.resolve(
        broken
          ? new Response("boom", { status: 500 })
          : Response.json([encode(tag)])
      )
    )
    fetchStub.set(gets)
    const registry = AtomRegistry.make()
    const view = tagsFor(tagsRequest("acme", "broken"))
    registry.mount(view)
    try {
      await vi.waitFor(() =>
        expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
      )
      broken = true
      elapse(31_000)
      returnToTab()
      await vi.waitFor(() =>
        expect(registry.get(view)).toMatchObject({
          _tag: "Failure",
          waiting: false
        })
      )
    } finally {
      registry.dispose()
    }
  })

  it("shows cached data on remount and refetches it in the background", async () => {
    const gets = serving(() => [tag])
    fetchStub.set(gets)
    const registry = AtomRegistry.make()
    const view = tagsFor(tagsRequest("acme", "remount"))
    const unmount = registry.mount(view)
    try {
      await vi.waitFor(() =>
        expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
      )
      unmount()
      await vi.waitFor(() => expect(registry.getNodes().has(view)).toBe(false))
      elapse(31_000)
      registry.mount(view)
      expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
      await vi.waitFor(() => expect(gets).toHaveBeenCalledTimes(2))
    } finally {
      registry.dispose()
    }
  })

  it("keeps an open optimistic edit through a background refetch", async () => {
    const finish = Promise.withResolvers<Response>()
    const gets = serving(() => [tag])
    fetchStub.set((input, init) => {
      if (init?.method === "PATCH") {
        return finish.promise
      }
      return gets(input, init)
    })
    const registry = AtomRegistry.make()
    const req = tagsRequest("acme", "optimistic")
    const view = tagsFor(req)
    const mutation = updateTag({ req, name: before })
    registry.mount(view)
    registry.mount(mutation)
    try {
      await vi.waitFor(() =>
        expect(registry.get(view)).toMatchObject({
          _tag: "Success",
          waiting: false
        })
      )
      registry.set(mutation, { name: after })
      const shown: Array<string> = []
      registry.subscribe(view, (result) => {
        if (AsyncResult.isSuccess(result)) shown.push(result.value[0].name)
      })
      elapse(31_000)
      returnToTab()
      await vi.waitFor(() => expect(gets).toHaveBeenCalledTimes(2))
      expect(shown).not.toContain(before)
      const current = registry.get(view)
      if (!AsyncResult.isSuccess(current)) throw new Error("lost the view")
      expect(current.value[0].name).toBe(after)
      finish.resolve(Response.json(encode({ ...tag, name: after })))
    } finally {
      registry.dispose()
    }
  })

  it("refetches a shown view at once when its key is invalidated", async () => {
    const gets = serving(() => [tag])
    fetchStub.set(gets)
    const registry = AtomRegistry.make()
    const view = tagsFor(tagsRequest("acme", "shown"))
    registry.mount(view)
    try {
      await vi.waitFor(() =>
        expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
      )
      await invalidateTags(registry, "shown")
      await vi.waitFor(() => expect(gets).toHaveBeenCalledTimes(2))
    } finally {
      registry.dispose()
    }
  })

  it("leaves an invalidated read alone until it is shown again, then paints it and refetches", async () => {
    const renamed = { ...tag, name: after }
    let current = tag
    const hiddenGets = vi.fn<() => void>()
    const shownGets = vi.fn<() => void>()
    fetchStub.set((input) => {
      const url = input instanceof Request ? input.url : String(input)
      if (url.includes("/hidden/")) hiddenGets()
      else shownGets()
      return Promise.resolve(Response.json([encode(current)]))
    })
    const registry = AtomRegistry.make()
    const hidden = tagsFor(tagsRequest("acme", "hidden"))
    const shown = tagsFor(tagsRequest("acme", "beside-hidden"))
    const unmount = registry.mount(hidden)
    registry.mount(shown)
    try {
      await vi.waitFor(() => {
        expect(AsyncResult.isSuccess(registry.get(hidden))).toBe(true)
        expect(AsyncResult.isSuccess(registry.get(shown))).toBe(true)
      })
      unmount()
      await vi.waitFor(() =>
        expect(registry.getNodes().has(hidden)).toBe(false)
      )
      current = renamed
      await invalidateTags(registry, "hidden", "beside-hidden")
      await vi.waitFor(() =>
        expect(registry.get(shown)).toMatchObject({ value: [{ name: after }] })
      )
      expect(hiddenGets).toHaveBeenCalledTimes(1)

      registry.mount(hidden)
      expect(registry.get(hidden)).toMatchObject({
        _tag: "Success",
        value: [{ name: before }]
      })
      await vi.waitFor(() =>
        expect(registry.get(hidden)).toMatchObject({
          value: [{ name: after }]
        })
      )
      expect(hiddenGets).toHaveBeenCalledTimes(2)
    } finally {
      registry.dispose()
    }
  })

  it("refetches a mutated view once and every other view on the key it publishes", async () => {
    const gets = new Map<string, number>()
    fetchStub.set((input) => {
      const url = input instanceof Request ? input.url : String(input)
      const slug = url.includes("/mutated/") ? "mutated" : "beside"
      gets.set(slug, (gets.get(slug) ?? 0) + 1)
      return Promise.resolve(Response.json([encode(tag)]))
    })
    const shared = Keys.tags(projectScope("acme", "shared-key"))
    const read = (slug: string) =>
      Atom.optimistic(
        query("tags", "list", {
          params: { orgSlug: "acme", slug },
          reactivityKeys: [shared]
        })
      )
    const mutated = read("mutated")
    const beside = read("beside")
    const edit = viewMutation(mutated, {
      name: "edit",
      predict: (tags, _input: void) => tags,
      call: () => Effect.void,
      confirm: (tags) => tags,
      publish: () => [shared]
    })
    const registry = AtomRegistry.make()
    registry.mount(mutated)
    registry.mount(beside)
    try {
      await vi.waitFor(() => {
        expect(AsyncResult.isSuccess(registry.get(mutated))).toBe(true)
        expect(AsyncResult.isSuccess(registry.get(beside))).toBe(true)
      })
      await fireMutation(registry, edit, undefined)
      await vi.waitFor(() =>
        expect(registry.get(mutated)).toMatchObject({ waiting: false })
      )
      await vi.waitFor(() => expect(gets.get("beside")).toBe(2))
      expect(gets.get("mutated")).toBe(2)
    } finally {
      registry.dispose()
    }
  })
})
