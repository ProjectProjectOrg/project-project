import { RegistryContext, useAtom, useAtomSet } from "@effect/atom-react"
import { DocTitle, type DocId, type DocTree } from "@pp/shared"
import * as Result from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import { useContext, useState } from "react"

import { fireMutation } from "@/api/viewMutation"
import {
  docsNotice,
  orgDocsRequest,
  renameOrgDoc
} from "@/features/docs/atoms/docs"
import { openDocs } from "@/features/docs/atoms/openDocs"
import { moveDoc } from "@/features/docs/lib/moveDoc"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

const isDocTitle = Schema.is(DocTitle)

type Renaming = Readonly<{
  id: DocId
  initial: string
  error: string | null
}>

export type DocTreeState = ReturnType<typeof useDocTree>

export function useDocTree(orgSlug: string, docs: DocTree, allOpen: boolean) {
  const registry = useContext(RegistryContext)
  const req = orgDocsRequest(orgSlug)
  const [opened, setOpened] = useAtom(openDocs)
  const [renaming, setRenaming] = useState<Renaming | null>(null)
  const setNotice = useAtomSet(docsNotice(req))
  const open = (id: DocId) => setOpened((current) => new Set(current).add(id))
  return {
    orgSlug,
    docs,
    allOpen,
    renaming,
    isOpen: (id: DocId) => allOpen || opened.has(id),
    open,
    toggle: (id: DocId) =>
      setOpened((current) => {
        const next = new Set(current)
        if (!next.delete(id)) next.add(id)
        return next
      }),
    startRename: (id: DocId, title: string) =>
      setRenaming({ id, initial: title, error: null }),
    cancelRename: () => setRenaming(null),
    rename: async (id: DocId, title: string) => {
      setNotice(null)
      if (!isDocTitle(title)) {
        setRenaming({
          id,
          initial: title,
          error: m.project_docs_title_invalid()
        })
        return
      }
      setRenaming(null)
      const renamed = await fireMutation(registry, renameOrgDoc({ req, id }), {
        title
      })
      if (Result.isFailure(renamed))
        setRenaming({
          id,
          initial: title,
          error: describeCause(renamed.cause)
        })
    },
    move: async (id: DocId, parentId: DocId | null) => {
      if (parentId !== null) open(parentId)
      await moveDoc(registry, { orgSlug, id }, { parentId })
    }
  }
}
