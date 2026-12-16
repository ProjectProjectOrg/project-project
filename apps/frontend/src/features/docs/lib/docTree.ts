import type { DocId, DocSummary, DocTree } from "@pp/shared"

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

export const canMoveUnder = (
  tree: DocTree,
  id: DocId,
  parentId: DocId | null
) =>
  tree.docs.some((doc) => doc.id === id && doc.parentId !== parentId) &&
  (parentId === null ||
    (parentId !== id && !descendantIds(tree, id).includes(parentId)))

export const withDoc = (tree: DocTree, doc: DocSummary) =>
  ({
    docs: [...tree.docs.filter((each) => each.id !== doc.id), doc]
  }) satisfies DocTree

export const withoutDoc = (tree: DocTree, id: DocId) => {
  const gone = new Set([id, ...descendantIds(tree, id)])
  return {
    docs: tree.docs.filter((doc) => !gone.has(doc.id))
  } satisfies DocTree
}
