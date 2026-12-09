import type { KeyLabels } from "@pp/ui/command-menu"
import { keyLabelsFrom } from "@pp/ui/lib/keyLabels"

import { editorMessages } from "@/features/editor/editorMessages"
import { getLocale } from "@/paraglide/runtime"

const labels = new Map<ReturnType<typeof getLocale>, KeyLabels>()

export const keyLabels = () => {
  const locale = getLocale()
  const cached = labels.get(locale)
  if (cached) return cached
  const keys = keyLabelsFrom(editorMessages)
  labels.set(locale, keys)
  return keys
}
