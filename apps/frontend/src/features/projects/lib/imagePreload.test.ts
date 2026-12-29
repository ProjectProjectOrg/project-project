// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"

import { preloadImage } from "./imagePreload"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

class FakeImage extends EventTarget {
  src = ""
  crossOrigin = ""
  decode = () => Promise.resolve()
}

describe("preloadImage", () => {
  it("dedups concurrent calls for the same URL into a single request", async () => {
    const created: FakeImage[] = []
    vi.stubGlobal(
      "Image",
      class extends FakeImage {
        constructor() {
          super()
          created.push(this)
        }
      }
    )

    const first = preloadImage("https://example.com/a.png")
    const second = preloadImage("https://example.com/a.png")

    expect(first).toBe(second)
    expect(created).toHaveLength(1)

    created[0].dispatchEvent(new Event("load"))
    await first
  })

  it("never rejects even when the underlying image fails to load", async () => {
    const created: FakeImage[] = []
    vi.stubGlobal(
      "Image",
      class extends FakeImage {
        constructor() {
          super()
          created.push(this)
        }
      }
    )

    const promise = preloadImage("https://example.com/broken.png")
    let rejected = false
    promise.catch(() => {
      rejected = true
    })

    created[0].dispatchEvent(new Event("error"))

    await expect(promise).resolves.toBeUndefined()
    expect(rejected).toBe(false)
  })

  it("does not retry a URL that already failed once", async () => {
    const created: FakeImage[] = []
    vi.stubGlobal(
      "Image",
      class extends FakeImage {
        constructor() {
          super()
          created.push(this)
        }
      }
    )

    const first = preloadImage("https://example.com/dead.png")
    created[0].dispatchEvent(new Event("error"))
    await first

    const second = preloadImage("https://example.com/dead.png")
    expect(created).toHaveLength(1)
    expect(second).toBe(first)
  })

  it("is a no-op when there is no browser Image constructor", async () => {
    vi.stubGlobal("Image", undefined)

    await expect(
      preloadImage("https://example.com/ssr.png")
    ).resolves.toBeUndefined()
  })
})
