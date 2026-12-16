import { $isListItemNode } from "@lexical/list"
import {
  $convertFromMarkdownString,
  $generateNodesFromMarkdownString
} from "@lexical/mdast"
import {
  $getRoot,
  $isElementNode,
  type LexicalNode,
  type SerializedLexicalNode
} from "lexical"

const $serialize = (node: LexicalNode): SerializedLexicalNode => {
  const json = $isListItemNode(node)
    ? { ...node.exportJSON(), value: 0, indent: 0 }
    : node.exportJSON()
  return $isElementNode(node)
    ? { ...json, children: node.getChildren().map($serialize) }
    : json
}

const keyOf = (node: LexicalNode) => JSON.stringify($serialize(node))

const commonPairs = (
  left: ReadonlyArray<string>,
  right: ReadonlyArray<string>
) => {
  const table = Array.from({ length: left.length + 1 }, () =>
    new Array<number>(right.length + 1).fill(0)
  )
  for (let i = left.length - 1; i >= 0; i--)
    for (let j = right.length - 1; j >= 0; j--)
      table[i][j] =
        left[i] === right[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1])
  const pairs: Array<readonly [number, number]> = []
  let i = 0
  let j = 0
  while (i < left.length && j < right.length)
    if (left[i] === right[j]) pairs.push([i++, j++])
    else if (table[i + 1][j] >= table[i][j + 1]) i++
    else j++
  return pairs
}

export const $replaceAll = (markdown: string) =>
  $convertFromMarkdownString(markdown)

export const $replaceChangedBlocks = (markdown: string) => {
  const root = $getRoot()
  const current = root.getChildren()
  const next = $generateNodesFromMarkdownString(markdown)
  const kept = new Map(
    commonPairs(current.map(keyOf), next.map(keyOf)).map(([i, j]) => [j, i])
  )
  const keptOld = new Set(kept.values())
  for (const [index, node] of current.entries())
    if (!keptOld.has(index)) node.remove()
  let previous: LexicalNode | null = null
  for (const [index, node] of next.entries()) {
    const old = kept.get(index)
    const placed = old === undefined ? node : current[old]
    if (old === undefined)
      if (previous === null) {
        const first = root.getFirstChild()
        if (first === null) root.append(placed)
        else first.insertBefore(placed)
      } else previous.insertAfter(placed)
    previous = placed
  }
}
