import { expect, it } from "@effect/vitest"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as TestClock from "effect/testing/TestClock"

import { LIVE_STREAM_REVALIDATE, revalidating } from "./liveStream"

it.effect("checks at most once per window and again after it", () =>
  Effect.gen(function* () {
    let runs = 0
    let allowed = true
    const check = yield* revalidating(
      Effect.sync(() => {
        runs++
        return allowed
      })
    )
    expect(yield* check).toBe(true)
    expect(yield* check).toBe(true)
    expect(runs).toBe(1)

    allowed = false
    yield* TestClock.adjust(
      Duration.subtract(LIVE_STREAM_REVALIDATE, Duration.millis(1))
    )
    expect(yield* check).toBe(true)
    expect(runs).toBe(1)

    yield* TestClock.adjust(Duration.millis(1))
    expect(yield* check).toBe(false)
    expect(runs).toBe(2)
  })
)
