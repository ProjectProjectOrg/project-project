// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { useVisibleRows } from "./useVisibleRows"

let frames: Array<FrameRequestCallback> = []
let resized: () => void = () => {}

beforeEach(() => {
  frames = []
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback)
    return frames.length
  })
  vi.stubGlobal("cancelAnimationFrame", () => {})
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe() {}
      disconnect() {}
    }
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

const mountList = () => {
  const root = document.createElement("div")
  root.dataset.scrollRoot = ""
  const content = document.createElement("div")
  content.dataset.scrollContent = ""
  const list = document.createElement("div")
  root.append(content)
  content.append(list)
  document.body.append(root)
  Object.defineProperty(root, "clientHeight", { value: 440 })
  Object.defineProperty(root, "scrollTop", { value: 0, writable: true })
  vi.spyOn(list, "getBoundingClientRect").mockImplementation(() =>
    DOMRect.fromRect({ y: -root.scrollTop })
  )
  let shown = true
  vi.spyOn(list, "getClientRects").mockImplementation(
    () =>
      ({
        length: shown ? 1 : 0,
        item: () => null,
        [Symbol.iterator]: () => [].values()
      }) satisfies DOMRectList
  )
  const scrollTo = (top: number) => {
    root.scrollTop = top
    root.dispatchEvent(new Event("scroll"))
  }
  const setShown = (next: boolean) => {
    shown = next
    act(resized)
  }
  return { listRef: { current: list }, scrollTo, setShown }
}

const flushFrames = () =>
  act(() => {
    const pending = frames
    frames = []
    for (const frame of pending) frame(0)
  })

it("measures scrolling once per frame", () => {
  const { listRef, scrollTo } = mountList()
  const { result } = renderHook(() => useVisibleRows(listRef, 1000, 44))
  expect(result.current).toEqual({ start: 0, end: 16 })

  scrollTo(2000)
  scrollTo(4180)
  expect(frames).toHaveLength(1)
  expect(result.current).toEqual({ start: 0, end: 16 })

  flushFrames()
  expect(result.current).toEqual({ start: 88, end: 112 })
})

it("ignores scrolling while collapsed and catches up when shown", () => {
  const { listRef, scrollTo, setShown } = mountList()
  const { result } = renderHook(() => useVisibleRows(listRef, 1000, 44))

  setShown(false)
  scrollTo(4180)
  expect(frames).toHaveLength(0)
  expect(result.current).toEqual({ start: 0, end: 0 })

  setShown(true)
  expect(result.current).toEqual({ start: 88, end: 112 })
})
