import type { DocId } from "@pp/shared"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Registry from "effect/reactivity/AtomRegistry"

import {
  orgDocFor,
  orgDocRequest,
  orgDocsFor,
  orgDocsRequest,
  orgRoomSnapshot
} from "@/features/docs/atoms/docs"
import { preloadDocRoomEditor } from "@/features/docs/components/DeferredDocRoomEditor"
import { docBeingCreated } from "@/features/docs/lib/createUntitledDoc"
import { projectOf } from "@/features/docs/lib/docSpaces"
import { project, projectRequest } from "@/features/projects/atoms/projects"
import { mountProject } from "@/features/projects/lib/mountProject"

// The page opens once the doc, the editor's code and the room's current
// state are in, so the title and the body appear together and the body
// can be typed in before the room connects.
export const loadDoc = async (
  registry: Registry.AtomRegistry,
  orgSlug: string,
  id: DocId,
  signal: AbortSignal
) => {
  const atom = orgDocFor(orgDocRequest(orgSlug, id))
  registry.mount(atom)()
  registry.mount(orgDocsFor(orgDocsRequest(orgSlug)))()
  const loadPage = async () => {
    const exit = await Effect.runPromiseExit(
      Registry.getResult(registry, atom),
      { signal }
    )
    const doc = Exit.isSuccess(exit) ? exit.value : null
    const slug = doc === null ? null : projectOf(doc.space)
    if (slug === null) return doc
    mountProject(registry, orgSlug, slug)
    await Effect.runPromiseExit(
      Registry.getResult(registry, project(projectRequest(orgSlug, slug))),
      { signal }
    )
    return doc
  }
  // A doc still being created has no room on the server yet; its editor
  // starts empty and joins the room once the doc exists.
  const creating = docBeingCreated(id) !== undefined
  const [doc, room] = await Promise.all([
    loadPage(),
    creating
      ? null
      : Effect.runPromiseExit(
          Registry.getResult(registry, orgRoomSnapshot(orgSlug, id)),
          { signal }
        ),
    preloadDocRoomEditor()
  ])
  return {
    doc,
    room: room !== null && Exit.isSuccess(room) ? room.value : null
  }
}
