// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { touchPress } from "./touchPress"

const at = { clientX: 100, clientY: 100 }

const pressRow = (onLongPress = vi.fn<() => boolean>(() => true)) => {
  const press = touchPress()
  press.start({ pointerType: "touch" })
  press.hold(at, onLongPress)
  return { press, onLongPress }
}

describe("touchPress", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it("fires once the finger has rested for the hold time", () => {
    const { onLongPress } = pressRow()
    vi.advanceTimersByTime(449)
    expect(onLongPress).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onLongPress).toHaveBeenCalledOnce()
  })

  it("is cancelled by scrolling, but not by a finger that wobbles", () => {
    const scrolled = pressRow()
    scrolled.press.move({ clientX: 100, clientY: 111 })
    const wobbled = pressRow()
    wobbled.press.move({ clientX: 103, clientY: 104 })
    vi.advanceTimersByTime(450)
    expect(scrolled.onLongPress).not.toHaveBeenCalled()
    expect(wobbled.onLongPress).toHaveBeenCalledOnce()
  })

  it("swallows only the click that ends a long press", () => {
    const { press } = pressRow()
    vi.advanceTimersByTime(450)
    expect(press.swallowsClick()).toBe(true)
    expect(press.swallowsClick()).toBe(false)
  })

  it("forgets the touch when a key is pressed, so Enter still opens a ticket", () => {
    const { press } = pressRow()
    vi.advanceTimersByTime(450)
    press.forget()
    expect(press.touching()).toBe(false)
    expect(press.swallowsClick()).toBe(false)
  })
})
