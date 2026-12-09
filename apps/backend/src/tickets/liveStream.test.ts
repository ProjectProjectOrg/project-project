import { expect, it } from "@effect/vitest"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as TestClock from "effect/testing/TestClock"

import {
  LIVE_STREAM_REVALIDATE,
  revalidating,
  sharedRevalidation
} from "./liveStream"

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

it.effect(
  "streams with the same key share one check until the last one ends",
  () =>
    Effect.gen(function* () {
      let runs = 0
      const check = Effect.sync(() => {
        runs++
        return true
      })
      const shared = yield* sharedRevalidation
      yield* Effect.scoped(
        Effect.gen(function* () {
          const first = yield* shared("session", check)
          const second = yield* shared("session", check)
          const other = yield* shared("other", check)
          expect(yield* first).toBe(true)
          expect(yield* second).toBe(true)
          expect(runs).toBe(1)
          yield* other
          expect(runs).toBe(2)
        })
      )
      yield* Effect.scoped(Effect.flatten(shared("session", check)))
      expect(runs).toBe(3)
    })
)
