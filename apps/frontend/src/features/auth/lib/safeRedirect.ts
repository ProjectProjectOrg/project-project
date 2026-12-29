import * as Predicate from "effect/Predicate"
import type * as Schema from "effect/Schema"

const hasControlOrSpace = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) <= 0x20) return true
  }
  return false
}

export const safeInternalPath = (
  value: Schema.Json | undefined,
  fallback = "/"
) => {
  if (!Predicate.isString(value)) return fallback
  if (!value.startsWith("/")) return fallback
  if (value.startsWith("//")) return fallback
  if (value.includes("\\")) return fallback
  if (hasControlOrSpace(value)) return fallback
  return value
}
