import type {
  DocSpaceRef,
  DocSummary,
  DocTree,
  OrgDocsQuery,
  SidebarPin
} from "@pp/shared"

import { docsIn, spaceInput } from "@/features/docs/lib/docSpaces"
import { docPins } from "@/features/pins/lib/pins"

export type DocsView =
  | Readonly<{ kind: "home" }>
  | Readonly<{ kind: "projects" }>
  | Readonly<{ kind: "space"; space: DocSpaceRef }>

export const docsInView = (tree: DocTree, view: DocsView) => {
  if (view.kind === "home") return tree
  if (view.kind === "space") return docsIn(tree, view.space)
  return {
    docs: tree.docs.filter((doc) => doc.space.kind === "project")
  } satisfies DocTree
}

export const searchScope = (view: DocsView) => {
  if (view.kind === "home") return {} satisfies OrgDocsQuery
  return (
    view.kind === "space" ? spaceInput(view.space) : { space: "project" }
  ) satisfies OrgDocsQuery
}

export const cardLimit = (view: DocsView) => (view.kind === "home" ? 4 : 8)

// A personal doc can't be pinned for everyone, so there your own pins are the cards.
export const cardDocs = (
  tree: DocTree,
  view: DocsView,
  pins: ReadonlyArray<SidebarPin>
) => {
  if (view.kind === "projects") return []
  const { docs } = docsInView(tree, view)
  const byId = new Map<string, DocSummary>(docs.map((doc) => [doc.id, doc]))
  const everyones = docs
    .filter((doc) => doc.pinned)
    .toSorted((a, b) => a.title.localeCompare(b.title))
  if (view.kind === "space" && view.space.kind !== "personal") return everyones
  const mine = docPins(pins).flatMap((pin) => byId.get(pin.ref) ?? [])
  return [...new Set([...mine, ...everyones])]
}

export const projectDocsView = (projectSlug: string) =>
  ({
    kind: "space",
    space: { kind: "project", projectSlug }
  }) satisfies DocsView
