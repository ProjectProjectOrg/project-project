import type { ViewDefinition, ViewSettings } from "@pp/shared"
import * as Atom from "effect/reactivity/Atom"

export type SaveViewRequest = Readonly<{
  orgSlug: string
  slug: string
  settings: ViewSettings
  initial: Omit<ViewDefinition, "settings">
}>

export const saveViewRequest = Atom.make<SaveViewRequest | null>(null).pipe(
  Atom.keepAlive
)
