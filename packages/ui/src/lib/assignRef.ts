import type { Ref } from "react"

export const assignRef = <T>(ref: Ref<T> | undefined, node: T | null) => {
  if (!ref || !("current" in ref)) return ref?.(node)
  ref.current = node
  return undefined
}
