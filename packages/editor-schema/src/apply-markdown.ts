import { $isListItemNode } from "@lexical/list"
import { $generateNodesFromMarkdownString } from "@lexical/mdast"
import {
  $getRoot,
  $isElementNode,
  type ElementNode,
  type LexicalNode,
  type SerializedLexicalNode
} from "lexical"

const ownJson = (node: LexicalNode) =>
  $isListItemNode(node)
    ? { ...node.exportJSON(), value: 0, indent: 0 }
    : node.exportJSON()

type SerializedTree = SerializedLexicalNode &
  Readonly<{ children?: ReadonlyArray<SerializedTree> }>

const serialize: (node: LexicalNode) => SerializedTree = (node) =>
  $isElementNode(node)
    ? { ...ownJson(node), children: node.getChildren().map(serialize) }
    : ownJson(node)

const keyOf = (node: LexicalNode) => JSON.stringify(serialize(node))

const ownKeyOf = (node: LexicalNode) =>
  JSON.stringify({ ...ownJson(node), children: null })

const commonPairs = (
  left: ReadonlyArray<string>,
  right: ReadonlyArray<string>
) => {
  const width = right.length + 1
  const table = Array.from({ length: (left.length + 1) * width }, () => 0)
  const at = (i: number, j: number) => table[i * width + j] ?? 0
  for (let i = left.length - 1; i >= 0; i--)
    for (let j = right.length - 1; j >= 0; j--)
      table[i * width + j] =
        left[i] === right[j]
          ? at(i + 1, j + 1) + 1
          : Math.max(at(i + 1, j), at(i, j + 1))
  const pairs: Array<readonly [number, number]> = []
  let i = 0
  let j = 0
  while (i < left.length && j < right.length)
    if (left[i] === right[j]) pairs.push([i++, j++])
    else if (at(i + 1, j) >= at(i, j + 1)) i++
    else j++
  return pairs
}

const holdsLines = (node: ElementNode) =>
  node
    .getChildren()
    .every((child) => !$isElementNode(child) || child.isInline())

const $patch = (old: LexicalNode, next: LexicalNode) => {
  if (!$isElementNode(old) || !$isElementNode(next)) return false
  if (ownKeyOf(old) !== ownKeyOf(next)) return false
  if (holdsLines(old) && holdsLines(next)) {
    for (const child of old.getChildren()) child.remove(true)
    old.append(...next.getChildren())
  } else $reconcile(old, next.getChildren())
  return true
}

const $reconcile = (parent: ElementNode, next: ReadonlyArray<LexicalNode>) => {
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
    while (i < pi && j < pj) {
      const old = current[i]
      const fresh = next[j]
      if (old === undefined || fresh === undefined || !$patch(old, fresh)) break
      placed.push(old)
      i++
      j++
    }
    while (i < pi) current[i++]?.remove(true)
    while (j < pj) {
      const fresh = next[j++]
      if (fresh !== undefined) placed.push(fresh)
    }
    const kept = current[pi]
    if (kept !== undefined) placed.push(kept)
    i = pi + 1
    j = pj + 1
  }
  let previous: LexicalNode | null = null
  for (const node of placed) {
    if (!node.getParent()?.is(parent)) {
      if (previous !== null) previous.insertAfter(node)
      else {
        const first = parent.getFirstChild()
        if (first === null) parent.append(node)
        else first.insertBefore(node)
      }
    }
    previous = node
  }
}

export const $applyMarkdown = (markdown: string) =>
  $reconcile($getRoot(), $generateNodesFromMarkdownString(markdown))
