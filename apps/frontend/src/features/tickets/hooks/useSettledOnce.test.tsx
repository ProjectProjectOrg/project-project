// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"

import { useSettledOnce } from "./useSettledOnce"

afterEach(cleanup)

it("stays settled for a key once it has settled, and waits again for a new key", () => {
  const { result, rerender } = renderHook(
    ({ id, settled }) => useSettledOnce(id, settled),
    { initialProps: { id: "a", settled: false } }
  )
  expect(result.current).toBe(false)
  rerender({ id: "a", settled: true })
  rerender({ id: "a", settled: false })
  expect(result.current).toBe(true)
  rerender({ id: "b", settled: false })
  expect(result.current).toBe(false)
})
