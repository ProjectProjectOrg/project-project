import {
  draggable,
  dropTargetForElements,
  type ElementDropTargetEventBasePayload,
  monitorForElements
} from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import { DocId, type DocTree } from "@pp/shared"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { useEffect, useEffectEvent, useState, type RefObject } from "react"

import type { DocTreeState } from "@/features/docs/components/docs-tree/useDocTree"
import { canMoveUnder } from "@/features/docs/lib/docTree"

const DocDragData = Schema.TaggedStruct("doc-tree-page", { id: DocId })

const decodeDrag = Schema.decodeUnknownOption(DocDragData)

type ElementDragPayload = ElementDropTargetEventBasePayload["source"]

const readDraggedId = ({ data }: ElementDragPayload) =>
  Option.getOrNull(Option.map(decodeDrag(data), (drag) => drag.id))

export function useDocDrag(
  ref: RefObject<HTMLDivElement | null>,
  id: DocId,
  enabled: boolean
) {
  useEffect(() => {
    const element = ref.current
    if (element === null || !enabled) return undefined
    return draggable({
      element,
      getInitialData: () => DocDragData.make({ id })
    })
  }, [ref, enabled, id])
}

export function useDraggedDoc(docs: DocTree) {
  const [dragged, setDragged] = useState<DocId | null>(null)
  useEffect(
    () =>
      monitorForElements({
        onDragStart: ({ source }) => setDragged(readDraggedId(source)),
        onDrop: () => setDragged(null)
      }),
    []
  )
  return dragged !== null && docs.docs.some((doc) => doc.id === dragged)
    ? dragged
    : null
}

export function useDocDrop(
  ref: RefObject<HTMLDivElement | null>,
  parentId: DocId | null,
  tree: DocTreeState,
  enabled: boolean
) {
  const [over, setOver] = useState(false)
  const accepts = useEffectEvent((source: ElementDragPayload) => {
    const dragged = readDraggedId(source)
    return dragged !== null && canMoveUnder(tree.docs, dragged, parentId)
  })
  const drop = useEffectEvent((source: ElementDragPayload) => {
    const dragged = readDraggedId(source)
    if (dragged !== null) void tree.move(dragged, parentId)
  })
  useEffect(() => {
    const element = ref.current
    if (element === null || !enabled) return undefined
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => accepts(source),
      onDragEnter: () => setOver(true),
      onDragLeave: () => setOver(false),
      onDrop: ({ source }) => {
        setOver(false)
        drop(source)
      }
    })
  }, [ref, enabled])
  return over
}
