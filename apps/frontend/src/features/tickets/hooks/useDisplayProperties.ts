import { useAtomValue } from "@effect/atom-react"
import * as Schema from "effect/Schema"
import { createContext, use } from "react"

import { currentUserId } from "@/features/auth/atoms/auth"
import { ProjectContext } from "@/features/projects/hooks/useProject"
import {
  createLocalStorageCodec,
  useLocalStorageState
} from "@/hooks/useLocalStorageState"

export const DISPLAY_PROPERTIES = [
  "tags",
  "git",
  "blockedBy",
  "blocking",
  "related",
  "duplicates",
  "epic",
  "estimate",
  "sprint",
  "assignee"
] as const

export type DisplayProperty = (typeof DISPLAY_PROPERTIES)[number]

const DEFAULT_HIDDEN: ReadonlyArray<DisplayProperty> = [
  "related",
  "duplicates",
  "tags"
]

const hiddenCodec = createLocalStorageCodec(Schema.Array(Schema.String))

// A page that mixes projects keeps one set for itself instead of each
// project's own: the name it is saved under and what starts hidden.
export const DisplayPropertiesScope = createContext<Readonly<{
  name: string
  hidden: ReadonlyArray<DisplayProperty>
}> | null>(null)

export function useDisplayProperties() {
  const scope = use(DisplayPropertiesScope)
  const project = use(ProjectContext)
  const viewerId = useAtomValue(currentUserId)
  const name =
    scope?.name ??
    (project === null ? "" : `${project.params.orgSlug}/${project.params.slug}`)
  const defaults = scope?.hidden ?? DEFAULT_HIDDEN
  const [hidden, setHidden] = useLocalStorageState(
    `projectproject:display-properties:${viewerId ?? ""}:${name}`,
    hiddenCodec,
    defaults
  )
  return {
    shows: (property: DisplayProperty) => !hidden.includes(property),
    toggle: (property: DisplayProperty) =>
      setHidden(
        hidden.includes(property)
          ? hidden.filter((name) => name !== property)
          : [...hidden, property]
      ),
    isDefault:
      hidden.length === defaults.length &&
      defaults.every((property) => hidden.includes(property)),
    reset: () => setHidden(defaults)
  }
}
