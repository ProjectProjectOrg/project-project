import type { DocId } from "@pp/shared"
import * as Atom from "effect/reactivity/Atom"

export const focusDocTitle = Atom.make<DocId | null>(null).pipe(Atom.keepAlive)
