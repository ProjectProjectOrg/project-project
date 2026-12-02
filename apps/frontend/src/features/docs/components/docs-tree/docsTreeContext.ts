import type { DocId } from "@pp/shared"
import { createContext, use } from "react"

import type { DocsRequest } from "@/features/docs/atoms/docs"
import type { DocNode } from "@/features/docs/lib/docTree"

export type DocsEditing =
  | Readonly<{
      kind: "create-folder"
      folder: string | null
      initial: string
      error: string | null
    }>
  | Readonly<{
      kind: "rename"
      node: DocNode
      initial: string
      error: string | null
    }>

export type DocsTree = Readonly<{
  req: DocsRequest
  canWrite: boolean
  activeId: DocId | null
  editing: DocsEditing | null
  edit: (editing: DocsEditing | null) => void
  submit: (editing: DocsEditing, name: string) => void
  createDoc: (folder: string | null) => void
  isOpen: (folder: string) => boolean
  toggle: (folder: string) => void
  left: (path: string, kind: DocNode["kind"]) => void
}>

export const DocsTreeContext = createContext<DocsTree | null>(null)

export function useDocsTree() {
  const tree = use(DocsTreeContext)
  if (tree === null) throw new Error("useDocsTree outside DocsTreeContext")
  return tree
}
