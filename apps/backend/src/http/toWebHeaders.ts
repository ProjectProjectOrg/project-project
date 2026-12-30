import type { Headers as PlatformHeaders } from "effect/http"
import * as Predicate from "effect/Predicate"

export const toWebHeaders = (h: PlatformHeaders.Headers) => {
  const out = new Headers()
  for (const [k, v] of Object.entries(h)) {
    if (Predicate.isString(v)) out.set(k, v)
  }
  return out
}
