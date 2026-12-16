import { DocId } from "@pp/shared"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

const DocDragData = Schema.TaggedStruct("doc-tree-page", { id: DocId })

const decodeDrag = Schema.decodeUnknownOption(DocDragData)

export const dragData = (id: DocId) => DocDragData.make({ id })

export const readDraggedId = (data: Record<string | symbol, unknown>) =>
  Option.getOrNull(Option.map(decodeDrag(data), (drag) => drag.id))
