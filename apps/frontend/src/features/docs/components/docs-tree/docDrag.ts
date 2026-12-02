import { DocId, DocPath } from "@pp/shared"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

const DocDragData = Schema.TaggedStruct("doc-tree-node", {
  kind: Schema.Literals(["doc", "folder"]),
  path: DocPath,
  id: Schema.NullOr(DocId)
})
type DocDragData = typeof DocDragData.Type

export type DraggedNode = Omit<DocDragData, "_tag">

const DocDropData = Schema.TaggedStruct("doc-tree-folder", {
  folder: Schema.NullOr(DocPath)
})

const decodeDrag = Schema.decodeUnknownOption(DocDragData)
const decodeDrop = Schema.decodeUnknownOption(DocDropData)

type DndData = Record<string | symbol, unknown>

export const dragData = (node: DraggedNode) => DocDragData.make(node)

export const dropData = (folder: DocPath | null) => DocDropData.make({ folder })

export const readDragData = (data: DndData) =>
  Option.getOrNull(decodeDrag(data))

export const readDropFolder = (data: DndData) =>
  Option.map(decodeDrop(data), (drop) => drop.folder)
