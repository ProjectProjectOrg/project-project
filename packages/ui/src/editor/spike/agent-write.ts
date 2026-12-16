import { $isListItemNode } from "@lexical/list"
import {
  $convertFromMarkdownString,
  $generateNodesFromMarkdownString
} from "@lexical/mdast"
import {
  $getRoot,
  $isElementNode,
  type ElementNode,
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

const ownKeyOf = (node: LexicalNode) => {
  const { children: _children, ...own } = $serialize(node) as SerializedLexicalNode & {
    children?: unknown
  }
  return JSON.stringify(own)
}

const holdsLines = (node: LexicalNode) =>
  $isElementNode(node) &&
  node.getChildren().every((child) => !$isElementNode(child) || child.isInline())

const $patch = (old: LexicalNode, next: LexicalNode) => {
  if (!$isElementNode(old) || !$isElementNode(next)) return false
  if (ownKeyOf(old) !== ownKeyOf(next)) return false
  if (holdsLines(old) && holdsLines(next)) {
    for (const child of old.getChildren()) child.remove(true)
    old.append(...next.getChildren())
  } else $reconcile(old, next.getChildren())
  return true
}

const $reconcile = (
  parent: ElementNode,
  next: ReadonlyArray<LexicalNode>
) => {
  const current = parent.getChildren()
  const currentKeys = current.map(keyOf)
  const nextKeys = next.map(keyOf)
  const pairs =
    current.length === next.length
      ? currentKeys.flatMap((key, index) =>
          key === nextKeys[index] ? [[index, index] as const] : []
        )
      : commonPairs(currentKeys, nextKeys)
  const placed: Array<LexicalNode> = []
  let i = 0
  let j = 0
  for (const [pi, pj] of [...pairs, [current.length, next.length] as const]) {
    while (i < pi && j < pj && $patch(current[i], next[j])) {
      placed.push(current[i])
      i++
      j++
    }
    while (i < pi) current[i++].remove(true)
    while (j < pj) placed.push(next[j++])
    if (pi < current.length) placed.push(current[pi])
    i = pi + 1
    j = pj + 1
  }
  let previous: LexicalNode | null = null
  for (const node of placed) {
    if (!node.getParent()?.is(parent)) {
      if (previous === null) {
        const first = parent.getFirstChild()
        if (first === null) parent.append(node)
        else first.insertBefore(node)
      } else previous.insertAfter(node)
    }
    previous = node
  }
}

export const $applyMarkdown = (markdown: string) =>
  $reconcile($getRoot(), $generateNodesFromMarkdownString(markdown))
