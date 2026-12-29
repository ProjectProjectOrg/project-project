import type { DocId } from "@pp/shared"
import * as Atom from "effect/reactivity/Atom"

const NONE: ReadonlySet<DocId> = new Set<DocId>()

export const openDocs = Atom.make(NONE).pipe(Atom.keepAlive)
