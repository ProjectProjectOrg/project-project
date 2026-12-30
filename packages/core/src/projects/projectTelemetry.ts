import * as Effect from "effect/Effect"

export function annotateProjectTelemetry<A, E, R>(
  operation: string,
  orgSlug: string,
  attributes: Readonly<Record<string, string>>,
  effect: Effect.Effect<A, E, R>
) {
  const annotations = { module: "Projects", operation, orgSlug, ...attributes }
  return Effect.annotateCurrentSpan(annotations).pipe(
    Effect.andThen(effect),
    Effect.annotateLogs(annotations)
  )
}
