import {
  ancestorFolders,
  docName,
  DocPath,
  parentFolder,
  type DocId,
  type DocSummary,
  type DocTree
} from "@pp/shared"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

export type DocNode =
  | Readonly<{ kind: "doc"; id: DocId; path: DocPath; name: string }>
  | Readonly<{
      kind: "folder"
      path: DocPath
      name: string
      children: ReadonlyArray<DocNode>
    }>

const decodePath = Schema.decodeUnknownOption(DocPath)

export const isWithin = (path: string, folder: string) =>
  path.startsWith(`${folder}/`)

export const docPathIn = (folder: string | null, typed: string) => {
  const name = typed.trim()
  return name === ""
    ? null
    : Option.getOrNull(decodePath(folder === null ? name : `${folder}/${name}`))
}

export const freeDocPath = (
  tree: DocTree,
  folder: string | null,
  base: string
) => {
  const taken = new Set(
    [...tree.docs.map((doc) => doc.path), ...allFolders(tree)].flatMap(
      (path) =>
        parentFolder(path) === folder ? [docName(path).toLowerCase()] : []
    )
  )
  const name = Array.from({ length: taken.size + 1 }, (_, index) =>
    index === 0 ? base : `${base} ${index + 1}`
  ).find((candidate) => !taken.has(candidate.toLowerCase()))
  return name === undefined ? null : docPathIn(folder, name)
}

const byName = (a: DocNode, b: DocNode) =>
  a.kind === b.kind
    ? a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
      a.name.localeCompare(b.name)
    : a.kind === "folder"
      ? -1
      : 1

const allFolders = (tree: DocTree) =>
  new Set([
    ...tree.folders,
    ...tree.docs.flatMap((doc) => ancestorFolders(doc.path))
  ])

export const docTreeNodes = (tree: DocTree) => {
  const folders = allFolders(tree)
  const nodesIn: (folder: string | null) => ReadonlyArray<DocNode> = (
    folder
  ) => {
    const inside = (path: string) => parentFolder(path) === folder
    const folderNodes = [...folders].filter(inside).flatMap((path) =>
      Option.match(decodePath(path), {
        onNone: () => [],
        onSome: (decoded) => [
          {
            kind: "folder" as const,
            path: decoded,
            name: docName(path),
            children: nodesIn(path)
          }
        ]
      })
    )
    const docNodes = tree.docs
      .filter((doc) => inside(doc.path))
      .map((doc) => ({
        kind: "doc" as const,
        id: doc.id,
        path: doc.path,
        name: docName(doc.path)
      }))
    return [...folderNodes, ...docNodes].toSorted(byName)
  }
  return nodesIn(null)
}

export const docsIn = (tree: DocTree, folder: string | null) =>
  tree.docs
    .filter((doc) => parentFolder(doc.path) === folder)
    .toSorted((a, b) =>
      docName(a.path).localeCompare(docName(b.path), undefined, {
        sensitivity: "base"
      })
    )

const withAncestors = (folders: ReadonlyArray<DocPath>, path: string) => {
  const known = new Set<string>(folders)
  const added = ancestorFolders(path).flatMap((folder) =>
    known.has(folder) ? [] : Option.toArray(decodePath(folder))
  )
  return [...folders, ...added]
}

export const withDoc = (tree: DocTree, doc: DocSummary) =>
  ({
    docs: [...tree.docs.filter((each) => each.id !== doc.id), doc],
    folders: withAncestors(tree.folders, doc.path)
  }) satisfies DocTree

export const withoutDoc = (tree: DocTree, id: DocId) =>
  ({
    docs: tree.docs.filter((doc) => doc.id !== id),
    folders: tree.folders
  }) satisfies DocTree

export const withFolder = (tree: DocTree, path: DocPath) =>
  ({
    docs: tree.docs,
    folders: withAncestors(
      tree.folders.includes(path) ? tree.folders : [...tree.folders, path],
      path
    )
  }) satisfies DocTree

const rebase = (path: DocPath, from: string, to: DocPath) =>
  path === from
    ? to
    : isWithin(path, from)
      ? Option.getOrElse(
          decodePath(`${to}${path.slice(from.length)}`),
          () => path
        )
      : path

export const withFolderMoved = (tree: DocTree, from: DocPath, to: DocPath) =>
  ({
    docs: tree.docs.map((doc) => ({
      ...doc,
      path: rebase(doc.path, from, to)
    })),
    folders: withAncestors(
      tree.folders.map((folder) => rebase(folder, from, to)),
      to
    )
  }) satisfies DocTree

export const withoutFolder = (tree: DocTree, path: DocPath) =>
  ({
    docs: tree.docs.filter((doc) => !isWithin(doc.path, path)),
    folders: tree.folders.filter(
      (folder) => folder !== path && !isWithin(folder, path)
    )
  }) satisfies DocTree

export type MovingNode = Readonly<{ kind: "doc" | "folder"; path: string }>

export const droppedPath = (node: MovingNode, folder: string | null) => {
  if (
    node.kind === "folder" &&
    folder !== null &&
    (folder === node.path || isWithin(folder, node.path))
  )
    return null
  if (parentFolder(node.path) === folder) return null
  return docPathIn(folder, docName(node.path))
}
