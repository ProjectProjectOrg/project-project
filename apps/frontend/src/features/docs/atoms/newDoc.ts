import * as Atom from "effect/reactivity/Atom"

export type NewDocRequest = Readonly<{
  orgSlug: string
  slug: string
  folder: string | null
}>

export const newDocRequest = Atom.make<NewDocRequest | null>(null).pipe(
  Atom.keepAlive
)
