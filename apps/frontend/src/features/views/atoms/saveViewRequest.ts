import type { ViewSettings } from "@pp/shared"
import * as Atom from "effect/reactivity/Atom"

export type SaveViewRequest = Readonly<{
  orgSlug: string
  slug: string
  settings: ViewSettings
}>

export const saveViewRequest = Atom.make<SaveViewRequest | null>(null).pipe(
  Atom.keepAlive
)
