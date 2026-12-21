import {
  $createListItemNode,
  $createListNode,
  $isListItemNode,
  $isListNode,
  type ListType
} from "@lexical/list"
import {
  $createParagraphNode,
  $createRangeSelection,
  $deepCopy,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isDecoratorNode,
  $isElementNode,
  $isParagraphNode,
  $isRangeSelection,
  $isRootNode,
  $setSelection,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey
} from "lexical"

import { $insertBasicBlock, type BasicBlockKind } from "../basic-blocks"

/*
 * A doc's blocks, as Notion has them: each top-level node is one, and so is
 * each item of a list, at any depth. A list item that only holds a nested
 * list is structure, not a block.
 */

const $isListHolder = (node: LexicalNode) =>
  $isListItemNode(node) &&
  node.getChildrenSize() === 1 &&
  $isListNode(node.getFirstChild())

export const $isDocBlock = (node: LexicalNode) => {
  const parent = node.getParent()
  if (parent === null) return false
  if ($isRootNode(parent)) return !$isListNode(node)
  return $isListItemNode(node) && !$isListHolder(node)
}

// The block `node` sits in.
export function $docBlockOf(node: LexicalNode | null) {
  for (let current = node; current !== null; current = current.getParent())
    if ($isDocBlock(current)) return current
  return null
}

// Every block, top to bottom.
export function $docBlocks() {
  const blocks: LexicalNode[] = []
  const visit = (node: LexicalNode) => {
    if ($isDocBlock(node)) blocks.push(node)
    if ($isListNode(node) || ($isListItemNode(node) && $isListHolder(node)))
      node.getChildren().forEach(visit)
    else if ($isListItemNode(node))
      node.getChildren().filter($isListNode).forEach(visit)
  }
  $getRoot().getChildren().forEach(visit)
  return blocks
}

export const $docBlocksByKey = (keys: ReadonlyArray<NodeKey>) =>
  keys.flatMap((key) => {
    const node = $getNodeByKey(key)
    return node !== null && node.isAttached() ? [node] : []
  })

// The block holding the caret, or the selection's first.
export function $docBlockAtSelection() {
  const selection = $getSelection()
  if ($isRangeSelection(selection))
    return $docBlockOf(selection.anchor.getNode())
  const first = selection?.getNodes()[0]
  return first === undefined ? null : $docBlockOf(first)
}

export type DocBlockDirection = "up" | "down"

// Swaps the block with its neighbour among its siblings. False at an edge.
export function $moveDocBlock(
  block: LexicalNode,
  direction: DocBlockDirection
) {
  const neighbour =
    direction === "up" ? block.getPreviousSibling() : block.getNextSibling()
  if (neighbour === null) return false
  if (direction === "up") neighbour.insertBefore(block)
  else neighbour.insertAfter(block)
  return true
}

// The item of a top-level list that holds `item`, at any depth.
function $topLevelItem(item: LexicalNode) {
  let current = item
  while (!$isRootNode(current.getParent()?.getParent() ?? null))
    current = current.getParentOrThrow()
  return current
}

// Puts `block` beside `anchor`. A list item only sits in a list, and any
// other block only outside one: a list item beside another block goes into
// a list of `listType`, and another block beside a list item goes beside
// that item's top-level item: before its list, or after it, splitting the
// list there.
function $putBeside(
  block: LexicalNode,
  anchor: LexicalNode,
  side: "before" | "after",
  listType: ListType
) {
  const put = (node: LexicalNode, beside: LexicalNode) =>
    side === "before" ? beside.insertBefore(node) : beside.insertAfter(node)
  if ($isListItemNode(block) && !$isListItemNode(anchor))
    put($createListNode(listType).append(block), anchor)
  else if (!$isListItemNode(block) && $isListItemNode(anchor))
    put(
      block,
      side === "before"
        ? anchor.getTopLevelElementOrThrow()
        : $topLevelItem(anchor)
    )
  else put(block, anchor)
}

const $listTypeOf = (block: LexicalNode) => {
  const list = block.getParent()
  return $isListNode(list) ? list.getListType() : "bullet"
}

// Moves `blocks` (in document order) as a run, before or after `target`.
export function $placeDocBlocks(
  blocks: ReadonlyArray<LexicalNode>,
  target: LexicalNode,
  side: "before" | "after"
) {
  let anchor = target
  blocks.forEach((block, index) => {
    if (block.is(anchor)) return
    $putBeside(block, anchor, index === 0 ? side : "after", $listTypeOf(block))
    anchor = block
  })
}

export function $duplicateDocBlocks(blocks: ReadonlyArray<LexicalNode>) {
  const last = blocks.at(-1)
  if (last === undefined) return []
  let anchor = last
  return blocks.map((block) => {
    const copy = $deepCopy(block)
    $putBeside(copy, anchor, "after", $listTypeOf(block))
    anchor = copy
    return copy
  })
}

// Removes the blocks and returns the block to select after: the one below,
// else the one above, else a fresh empty line.
export function $removeDocBlocks(blocks: ReadonlyArray<LexicalNode>) {
  const all = $docBlocks()
  const removing = new Set(blocks.map((block) => block.getKey()))
  const index = all.findIndex((block) => removing.has(block.getKey()))
  const after = all.slice(index).find((block) => !removing.has(block.getKey()))
  const before = all
    .slice(0, index)
    .findLast((block) => !removing.has(block.getKey()))
  for (const block of blocks) {
    const parent = block.getParent()
    block.remove()
    if ($isListNode(parent) && parent.isEmpty()) parent.remove()
  }
  if ($getRoot().isEmpty()) {
    const line = $createParagraphNode()
    $getRoot().append(line)
    return line
  }
  return after ?? before ?? null
}

// A range over the blocks' whole content, for copying or turning them into
// another kind.
export function $selectDocBlocks(blocks: ReadonlyArray<LexicalNode>) {
  const first = blocks[0]
  const last = blocks.at(-1)
  if (first === undefined || last === undefined) return null
  const selection = $createRangeSelection()
  const start = $isElementNode(first) ? first : first.getParentOrThrow()
  const end = $isElementNode(last) ? last : last.getParentOrThrow()
  const startOffset = $isElementNode(first) ? 0 : first.getIndexWithinParent()
  const endOffset = $isElementNode(last)
    ? last.getChildrenSize()
    : last.getIndexWithinParent() + 1
  selection.anchor.set(start.getKey(), startOffset, "element")
  selection.focus.set(end.getKey(), endOffset, "element")
  $setSelection(selection)
  return selection
}

// Turns the blocks into `kind`, keeping their text.
export function $turnDocBlocksInto(
  editor: LexicalEditor,
  blocks: ReadonlyArray<LexicalNode>,
  kind: BasicBlockKind
) {
  const text = blocks.filter((block) => !$isDecoratorNode(block))
  if ($selectDocBlocks(text) === null) return
  $insertBasicBlock(editor, kind)
}

// Puts the caret at the end of the block's text, or on a line after it when
// it has none to type in (a divider, an embed).
export function $editDocBlock(block: LexicalNode) {
  if ($isElementNode(block)) {
    block.selectEnd()
    return
  }
  const next = block.getNextSibling()
  if (next !== null && $isElementNode(next)) {
    next.selectStart()
    return
  }
  const line = $createParagraphNode()
  block.insertAfter(line)
  line.selectStart()
}

// A new empty line after the block, ready to type in: the block itself when
// it is an empty line already. In a list, the line is the list's next item.
export function $lineBelowDocBlock(block: LexicalNode) {
  if ($isParagraphNode(block) && block.isEmpty()) {
    block.selectStart()
    return block
  }
  const list = block.getParent()
  const line = $isListItemNode(block)
    ? $createListItemNode(
        $isListNode(list) && list.getListType() === "check" ? false : undefined
      )
    : $createParagraphNode()
  block.insertAfter(line)
  line.selectStart()
  return line
}

// The blocks the current selection touches, in document order.
export function $docBlocksInSelection() {
  const nodes = $getSelection()?.getNodes() ?? []
  const touched = new Set(
    nodes.flatMap((node) => {
      const block = $docBlockOf(node)
      return block === null ? [] : [block.getKey()]
    })
  )
  return $docBlocks().filter((block) => touched.has(block.getKey()))
}
