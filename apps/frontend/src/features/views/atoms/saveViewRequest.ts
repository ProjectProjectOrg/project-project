import type { ViewDefinition, ViewSettings } from "@pp/shared"
import * as Atom from "effect/reactivity/Atom"

import type { SavedView } from "@/features/views/lib/savedViews"

export type SaveViewRequest = Readonly<{
  orgSlug: string
  slug: string
  settings: ViewSettings
  initial: Omit<ViewDefinition, "settings">
  // Who sees the new view, when the form offers the choice.
  scope: SavedView["kind"]
}>

export const saveViewRequest = Atom.make<SaveViewRequest | null>(null).pipe(
  Atom.keepAlive
)
