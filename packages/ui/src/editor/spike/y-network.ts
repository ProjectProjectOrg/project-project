import { $isListItemNode } from "@lexical/list"
import {
  $getRoot,
  $isRangeSelection,
  type LexicalEditor,
  type TextNode
} from "lexical"

import { Y } from "./y-harness"

type Peer = Readonly<{ doc: Y.Doc; outbox: Array<Uint8Array> }>

export const REMOTE = Symbol("remote")

export const createNetwork = (docs: ReadonlyArray<Y.Doc>) => {
  const peers: ReadonlyArray<Peer> = docs.map((doc) => {
    const peer = { doc, outbox: [] as Array<Uint8Array> }
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== REMOTE) peer.outbox.push(update)
    })
    return peer
  })
  const flush = () => {
    let moved = true
    while (moved) {
      moved = false
      for (const from of peers)
        for (const update of from.outbox.splice(0)) {
          moved = true
          for (const to of peers)
            if (to !== from) Y.applyUpdate(to.doc, update, REMOTE)
        }
    }
  }
  return { flush }
}

export const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const $textAt = (needle: string): readonly [TextNode, number] => {
  for (const node of $getRoot().getAllTextNodes()) {
    const offset = node.getTextContent().indexOf(needle)
    if (offset !== -1) return [node, offset]
  }
  throw new Error(`No text node contains ${JSON.stringify(needle)}`)
}

const at = (needle: string, after: boolean) => {
  const [node, offset] = $textAt(needle)
  const point = after ? offset + needle.length : offset
  const selection = node.select(point, point)
  if (!$isRangeSelection(selection)) throw new Error("No range selection")
  return selection
}

export const typeAt = (
  editor: LexicalEditor,
  needle: string,
  text: string,
  after = true
) =>
  editor.update(() => at(needle, after).insertText(text), { discrete: true })

export const splitAt = (editor: LexicalEditor, needle: string) =>
  editor.update(() => at(needle, false).insertParagraph(), {
    discrete: true
  })

export const joinBefore = (editor: LexicalEditor, needle: string) =>
  editor.update(() => at(needle, false).deleteCharacter(true), {
    discrete: true
  })

export const toggleChecked = (editor: LexicalEditor, needle: string) =>
  editor.update(
    () => {
      const [node] = $textAt(needle)
      const item = node.getParents().find($isListItemNode)
      if (item === undefined) throw new Error("Not in a list item")
      item.setChecked(!item.getChecked())
    },
    { discrete: true }
  )
