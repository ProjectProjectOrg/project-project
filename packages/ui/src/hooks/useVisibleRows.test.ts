// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { useVisibleRows } from "./useVisibleRows"

let resized: () => void = () => {}

beforeEach(() => {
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
  const scrollTo = (top: number) =>
    act(() => {
      root.scrollTop = top
      root.dispatchEvent(new Event("scroll"))
    })
  const setShown = (next: boolean) => {
    shown = next
    act(resized)
  }
  return { listRef: { current: list }, scrollTo, setShown }
}

it("renders further ahead than behind as soon as a scroll leaves the rendered rows", () => {
  const { listRef, scrollTo } = mountList()
  const { result } = renderHook(() => useVisibleRows(listRef, 1000, 44))
  expect(result.current).toEqual({ start: 0, end: 24 })

  scrollTo(4180)
  expect(result.current).toEqual({ start: 56, end: 176 })
})

it("keeps the rendered rows when the scroll turns back", () => {
  const { listRef, scrollTo } = mountList()
  const { result } = renderHook(() => useVisibleRows(listRef, 1000, 44))
  scrollTo(4180)
  const rendered = result.current

  scrollTo(3940)
  expect(result.current).toBe(rendered)
})

it("ignores scrolling while collapsed and catches up when shown", () => {
  const { listRef, scrollTo, setShown } = mountList()
  const { result } = renderHook(() => useVisibleRows(listRef, 1000, 44))

  setShown(false)
  scrollTo(4180)
  expect(result.current).toEqual({ start: 0, end: 0 })

  setShown(true)
  expect(result.current).toEqual({ start: 80, end: 120 })
})
