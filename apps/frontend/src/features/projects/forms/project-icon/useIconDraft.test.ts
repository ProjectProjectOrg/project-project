// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import type { IconTreatment } from "@/features/projects/lib/iconDraft"

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

const built = vi.hoisted(() => ({ calls: 0 }))

// oxlint-disable-next-line anti-slop/no-module-mocking, typescript/no-floating-promises -- the preview is drawn on a canvas, which jsdom can't, and useIconDraft takes no renderer; bun hoists vi.mock, where it cannot be awaited
vi.mock("@/features/projects/lib/iconDraft", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/projects/lib/iconDraft")>()
  return {
    ...actual,
    buildDraftPreview: vi.fn<typeof actual.buildDraftPreview>(
      async (_bitmap, requested, tolerance) => {
        built.calls += 1
        return {
          release: () => undefined,
          cutoutUrl: `blob:cutout-${tolerance}`,
          fullUrl: `blob:full-${tolerance}`,
          clean: true,
          reason: null,
          transparent: false,
          treatment: requested
        }
      }
    )
  }
})

import { useIconDraft, type AcceptedIcon } from "./useIconDraft"

const TOLERANCE = 24

beforeEach(() => {
  built.calls = 0
  vi.stubGlobal("createImageBitmap", async () => ({ close: () => {} }))
  vi.stubGlobal("URL", {
    createObjectURL: () => "blob:source",
    revokeObjectURL: () => undefined
  })
})

afterEach(() => vi.unstubAllGlobals())

const pngFile = () => new File(["x"], "icon.png", { type: "image/png" })

const acceptedDraft = async () => {
  const { result } = renderHook(() => useIconDraft())
  await act(async () => {
    await result.current.accept(pngFile(), {
      treatment: "sticker",
      tolerance: TOLERANCE
    })
  })
  return result
}

it("switches treatment without rebuilding the renders", async () => {
  const result = await acceptedDraft()
  expect(built.calls).toBe(1)

  let resolved: IconTreatment | null = null
  await act(async () => {
    resolved = await result.current.restyle("full_bleed", TOLERANCE)
  })

  expect(built.calls).toBe(1)
  expect(resolved).toBe("full_bleed")
  expect(result.current.preview?.cutoutUrl).toBe(`blob:cutout-${TOLERANCE}`)
  expect(result.current.preview?.fullUrl).toBe(`blob:full-${TOLERANCE}`)
})

it("rebuilds the renders when the tolerance moves", async () => {
  const result = await acceptedDraft()

  await act(async () => {
    await result.current.restyle("sticker", TOLERANCE + 10)
  })

  expect(built.calls).toBe(2)
  expect(result.current.preview?.cutoutUrl).toBe(
    `blob:cutout-${TOLERANCE + 10}`
  )
})

it("discards an older tolerance render when returning to the cached tolerance", async () => {
  const { buildDraftPreview } =
    await import("@/features/projects/lib/iconDraft")
  const result = await acceptedDraft()
  const pending = deferred<Awaited<ReturnType<typeof buildDraftPreview>>>()
  vi.mocked(buildDraftPreview).mockReturnValueOnce(pending.promise)
  let restyling: Promise<IconTreatment | null>
  let latest: IconTreatment | null = null
  act(() => {
    restyling = result.current.restyle("sticker", TOLERANCE + 10)
  })
  await act(async () => {
    latest = await result.current.restyle("full_bleed", TOLERANCE)
    pending.resolve({
      release: () => undefined,
      cutoutUrl: "blob:stale-cutout",
      fullUrl: "blob:stale-full",
      clean: true,
      reason: null,
      transparent: false,
      treatment: "sticker"
    })
    expect(await restyling).toBeNull()
  })
  expect(latest).toBe("full_bleed")
  expect(result.current.preview?.fullUrl).toBe(`blob:full-${TOLERANCE}`)
})

it("closes a bitmap decoded after the editor unmounts", async () => {
  const close = vi.fn<() => void>()
  const bitmap: ImageBitmap = { close, width: 1, height: 1 }
  const pending = deferred<ImageBitmap>()
  vi.stubGlobal("createImageBitmap", () => pending.promise)
  const { result, unmount } = renderHook(() => useIconDraft())
  const accepting = result.current.accept(pngFile())
  unmount()
  pending.resolve(bitmap)
  expect(await accepting).toBeNull()
  expect(close).toHaveBeenCalledOnce()
})

it("revokes preview URLs produced after the editor unmounts", async () => {
  const { buildDraftPreview } =
    await import("@/features/projects/lib/iconDraft")
  const pending = deferred<Awaited<ReturnType<typeof buildDraftPreview>>>()
  vi.mocked(buildDraftPreview).mockReturnValueOnce(pending.promise)
  const release = vi.fn<() => void>()
  const { result, unmount } = renderHook(() => useIconDraft())
  let accepting: Promise<AcceptedIcon | null>
  await act(async () => {
    accepting = result.current.accept(pngFile())
    await Promise.resolve()
  })
  unmount()
  pending.resolve({
    release,
    cutoutUrl: "blob:late-cutout",
    fullUrl: "blob:late-full",
    clean: true,
    reason: null,
    transparent: false,
    treatment: "sticker"
  })
  expect(await accepting!).toBeNull()
  expect(release).toHaveBeenCalledOnce()
})

it("never reports a saved source as a newly picked file during priming", async () => {
  const { buildDraftPreview } =
    await import("@/features/projects/lib/iconDraft")
  const pending = deferred<Awaited<ReturnType<typeof buildDraftPreview>>>()
  vi.mocked(buildDraftPreview).mockReturnValueOnce(pending.promise)
  vi.stubGlobal("fetch", async () => ({
    ok: true,
    blob: async () => pngFile()
  }))
  const names: Array<string | null> = []
  const { result, rerender } = renderHook(() => {
    const draft = useIconDraft()
    names.push(draft.fileName())
    return draft
  })
  let priming: Promise<void>
  await act(async () => {
    priming = result.current.primeFrom("/saved-icon", {
      treatment: "sticker",
      tolerance: TOLERANCE
    })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
  rerender()
  expect(result.current.fileName()).toBeNull()
  await act(async () => {
    pending.resolve({
      release: () => undefined,
      cutoutUrl: "blob:saved-cutout",
      fullUrl: "blob:saved-full",
      clean: true,
      reason: null,
      transparent: false,
      treatment: "sticker"
    })
    await priming
  })
  expect(names.every((name) => name === null)).toBe(true)
})

it("keeps the saved treatment when a saved source reclassifies", async () => {
  const { buildDraftPreview } =
    await import("@/features/projects/lib/iconDraft")
  vi.mocked(buildDraftPreview).mockResolvedValueOnce({
    release: () => undefined,
    cutoutUrl: "blob:saved-cutout",
    fullUrl: "blob:saved-full",
    clean: false,
    reason: "background",
    transparent: false,
    treatment: "full_bleed"
  })
  const { result } = renderHook(() => useIconDraft())
  let accepted: AcceptedIcon | null = null
  await act(async () => {
    accepted = await result.current.accept(
      pngFile(),
      { treatment: "sticker", tolerance: TOLERANCE },
      true
    )
  })
  expect(accepted).toEqual({ url: "blob:source", treatment: "sticker" })
})
