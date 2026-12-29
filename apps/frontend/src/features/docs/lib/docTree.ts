import {
  MAX_DOC_DEPTH,
  type DocId,
  type DocSummary,
  type DocTree,
  type MoveOrgDocInput
} from "@pp/shared"

import { spaceOfMove } from "./docSpaces"

export type DocNode = DocSummary &
  Readonly<{ children: ReadonlyArray<DocNode> }>

const byTitle = (a: DocSummary, b: DocSummary) =>
  a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) ||
  a.title.localeCompare(b.title)

export const childrenOf = (tree: DocTree, parentId: DocId | null) =>
  tree.docs.filter((doc) => doc.parentId === parentId).toSorted(byTitle)

export const docTreeNodes = (tree: DocTree) => {
  const nodesUnder: (parentId: DocId | null) => ReadonlyArray<DocNode> = (
    parentId
  ) =>
    childrenOf(tree, parentId).map((doc) => ({
      ...doc,
      children: nodesUnder(doc.id)
    }))
  return nodesUnder(null)
}

export const visibleNodes: (
  nodes: ReadonlyArray<DocNode>,
  isOpen: (id: DocId) => boolean,
  depth?: number
) => ReadonlyArray<Readonly<{ node: DocNode; depth: number }>> = (
  nodes,
  isOpen,
  depth = 0
) =>
  nodes.flatMap((node) => [
    { node, depth },
    ...(isOpen(node.id) ? visibleNodes(node.children, isOpen, depth + 1) : [])
  ])

const everyNode = (nodes: ReadonlyArray<DocNode>) =>
  visibleNodes(nodes, () => true)

export const ancestorsOf = (tree: DocTree, id: DocId) => {
  const byId = new Map(tree.docs.map((doc) => [doc.id, doc]))
  const ancestors: Array<DocSummary> = []
  let parentId = byId.get(id)?.parentId ?? null
  while (parentId !== null) {
    const parent = byId.get(parentId)
    if (parent === undefined || ancestors.includes(parent)) break
    ancestors.unshift(parent)
    parentId = parent.parentId
  }
  return ancestors
}

export const matchingDocs = (tree: DocTree, filter: string) => {
  const needle = filter.trim().toLowerCase()
  return tree.docs.filter((doc) => doc.title.toLowerCase().includes(needle))
}

export const jumpRows = (tree: DocTree, filter: string) =>
  filter.trim() === ""
    ? everyNode(docTreeNodes(tree)).map(({ node, depth }) => ({
        doc: node,
        depth,
        parent: null
      }))
    : matchingDocs(tree, filter)
        .toSorted(byTitle)
        .map((doc) => ({
          doc,
          depth: 0,
          parent: ancestorsOf(tree, doc.id).at(-1)?.title ?? null
        }))

export const docBranch = (tree: DocTree, id: DocId) => {
  const root = ancestorsOf(tree, id)[0]?.id ?? id
  const branch = everyNode(
    docTreeNodes(tree).filter((node) => node.id === root)
  )
  return branch.length > 1 ? branch : []
}

export const withAncestors = (
  tree: DocTree,
  docs: ReadonlyArray<DocSummary>
) => {
  const kept = new Set(
    docs.flatMap((doc) => [doc, ...ancestorsOf(tree, doc.id)])
  )
  return { docs: tree.docs.filter((doc) => kept.has(doc)) } satisfies DocTree
}

export const descendantIds = (tree: DocTree, id: DocId) => {
  const found: Array<DocId> = []
  const visit = (parentId: DocId) => {
    for (const child of tree.docs) {
      if (child.parentId === parentId && !found.includes(child.id)) {
        found.push(child.id)
        visit(child.id)
      }
    }
  }
  visit(id)
  return found
}

const depthOf = (tree: DocTree, id: DocId | null) =>
  id === null ? 0 : ancestorsOf(tree, id).length + 1

const levelsBelow: (tree: DocTree, id: DocId) => number = (tree, id) =>
  Math.max(
    0,
    ...childrenOf(tree, id).map((child) => 1 + levelsBelow(tree, child.id))
  )

export const canHaveSubpages = (tree: DocTree, id: DocId) =>
  depthOf(tree, id) < MAX_DOC_DEPTH

export const canMoveUnder = (
  tree: DocTree,
  id: DocId,
  parentId: DocId | null
) =>
  tree.docs.some((doc) => doc.id === id && doc.parentId !== parentId) &&
  (parentId === null ||
    (parentId !== id && !descendantIds(tree, id).includes(parentId))) &&
  depthOf(tree, parentId) + 1 + levelsBelow(tree, id) <= MAX_DOC_DEPTH

export const withDoc = (tree: DocTree, doc: DocSummary) =>
  ({
    docs: [...tree.docs.filter((each) => each.id !== doc.id), doc]
  }) satisfies DocTree

export const withDocMoved = (tree: DocTree, id: DocId, to: MoveOrgDocInput) => {
  const space = spaceOfMove(to)
  const carried = new Set([id, ...descendantIds(tree, id)])
  return {
    docs: tree.docs.map((doc) => {
      if (!carried.has(doc.id)) return doc
      return {
        ...doc,
        parentId: doc.id === id ? to.parentId : doc.parentId,
        space: space ?? doc.space,
        pinned: doc.pinned && space?.kind !== "personal"
      }
    })
  } satisfies DocTree
}

export const withoutDoc = (tree: DocTree, id: DocId) => {
  const gone = new Set([id, ...descendantIds(tree, id)])
  return {
    docs: tree.docs.filter((doc) => !gone.has(doc.id))
  } satisfies DocTree
}
