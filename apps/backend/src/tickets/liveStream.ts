import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"

export const LIVE_STREAM_REVALIDATE = Duration.seconds(15)

export const revalidating = <A, E, R>(check: Effect.Effect<A, E, R>) =>
  Effect.cachedWithTTL(check, LIVE_STREAM_REVALIDATE)
