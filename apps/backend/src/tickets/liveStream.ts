import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"

export const LIVE_STREAM_REVALIDATE = Duration.seconds(15)

export const revalidating = <A, E, R>(check: Effect.Effect<A, E, R>) =>
  Effect.cachedWithTTL(check, LIVE_STREAM_REVALIDATE)

type SharedCheck = Readonly<{ check: Effect.Effect<boolean>; streams: number }>

export const sharedRevalidation = Effect.sync(() => {
  const checks = new Map<string, SharedCheck>()
  return (key: string, check: Effect.Effect<boolean>) =>
    Effect.acquireRelease(
      Effect.flatMap(revalidating(check), (fresh) =>
        Effect.sync(() => {
          const shared = checks.get(key) ?? { check: fresh, streams: 0 }
          checks.set(key, { check: shared.check, streams: shared.streams + 1 })
          return shared.check
        })
      ),
      () =>
        Effect.sync(() => {
          const shared = checks.get(key)
          if (shared === undefined) return
          if (shared.streams <= 1) checks.delete(key)
          else checks.set(key, { ...shared, streams: shared.streams - 1 })
        })
    )
})
