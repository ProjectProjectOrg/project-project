import type { DocId, DocTree } from "@pp/shared"
import { createContext, use } from "react"

import type { DocsRequest } from "@/features/docs/atoms/docs"

export type DocsRenaming = Readonly<{
  id: DocId
  initial: string
  error: string | null
}>

export type DocsTree = Readonly<{
  req: DocsRequest
  docs: DocTree
  canWrite: boolean
  activeId: DocId | null
  renaming: DocsRenaming | null
  rename: (renaming: DocsRenaming | null) => void
  submitRename: (id: DocId, title: string) => void
  createDoc: (parentId: DocId | null) => void
  move: (id: DocId, parentId: DocId | null) => void
  isOpen: (id: DocId) => boolean
  toggle: (id: DocId) => void
  left: (id: DocId) => void
}>

export const DocsTreeContext = createContext<DocsTree | null>(null)

export function useDocsTree() {
  const tree = use(DocsTreeContext)
  if (tree === null) throw new Error("useDocsTree outside DocsTreeContext")
  return tree
}
