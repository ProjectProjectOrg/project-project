import type { Ref } from "react"

export const assignRef = <T>(ref: Ref<T> | undefined, node: T | null) => {
  if (ref && "current" in ref) ref.current = node
  else ref?.(node)
}
