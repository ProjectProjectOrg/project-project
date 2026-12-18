import { RegistryContext, useAtom, useAtomValue } from "@effect/atom-react"
import { ProjectPolicy } from "@pp/access/policies"
import { DocId, DocTitle, type DocTree, type Project } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Plus } from "@pp/ui/icons"
import {
  SidebarBack,
  SidebarNote,
  SidebarPanelBody,
  SidebarPanelHeader
} from "@pp/ui/sidebar"
import { Link, useNavigate, useParams } from "@tanstack/react-router"
import * as Option from "effect/Option"
import * as Result from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import { useContext, useRef, useState, type ReactNode } from "react"

import { fireMutation } from "@/api/viewMutation"
import {
  docsFor,
  docsNotice,
  docsRequest,
  moveDoc,
  renameDoc,
  type DocsRequest
} from "@/features/docs/atoms/docs"
import {
  DocsTreeContext,
  type DocsRenaming,
  type DocsTree
} from "@/features/docs/components/docs-tree/docsTreeContext"
import {
  DocTreeItems,
  useDocDrop
} from "@/features/docs/components/docs-tree/DocTreeItem"
import { PinnedDocs } from "@/features/docs/components/docs-tree/PinnedDocs"
import { useCreateDoc } from "@/features/docs/hooks/useCreateDoc"
import {
  ancestorsOf,
  descendantIds,
  docTreeNodes
} from "@/features/docs/lib/docTree"
import { projectRequest } from "@/features/projects/atoms/projects"
import { ProjectContext } from "@/features/projects/hooks/useProject"
import { useProjectActor } from "@/hooks/useActor"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

const decodeDocId = Schema.decodeUnknownOption(DocId)
const isDocTitle = Schema.is(DocTitle)

const noDocs: DocTree = { docs: [] }

export function DocsSidebar({
  orgSlug,
  project
}: Readonly<{ orgSlug: string; project: Project }>) {
  return (
    <ProjectContext value={projectRequest(orgSlug, project.slug)}>
      <SidebarBack
        label={project.name}
        render={
          <Link
            to="/orgs/$orgSlug/projects/$slug"
            params={{ orgSlug, slug: project.slug }}
          />
        }
      />
      <DocsPanel req={docsRequest(orgSlug, project.slug)} />
    </ProjectContext>
  )
}

function DocsPanel({ req }: Readonly<{ req: DocsRequest }>) {
  const result = useAtomValue(docsFor(req))
  const docs = Result.isSuccess(result) ? result.value : noDocs
  const tree = useDocsTreeState(req, docs)
  const nodes = docTreeNodes(docs)
  return (
    <DocsTreeContext value={tree}>
      <SidebarPanelHeader
        title={m.project_docs_title()}
        trailing={
          tree.canWrite ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="-my-1"
              aria-label={m.project_docs_new_doc()}
              onClick={() => tree.createDoc(null)}
            >
              <Plus aria-hidden />
            </Button>
          ) : undefined
        }
      />
      <SidebarPanelBody label={m.project_docs_title()}>
        <TopLevel>
          {Result.isFailure(result) ? (
            <SidebarNote tone="error">
              {m.project_docs_load_error_title()}
            </SidebarNote>
          ) : null}
          <PinnedDocs />
          <DocTreeItems nodes={nodes} />
          {Result.isSuccess(result) && nodes.length === 0 ? (
            <SidebarNote>{m.project_docs_empty()}</SidebarNote>
          ) : null}
          {tree.notice === null ? null : (
            <SidebarNote tone="error">{tree.notice}</SidebarNote>
          )}
        </TopLevel>
      </SidebarPanelBody>
    </DocsTreeContext>
  )
}

// The panel's empty space takes a dropped page to the top level.
function TopLevel({ children }: Readonly<{ children: ReactNode }>) {
  const ref = useRef<HTMLDivElement>(null)
  useDocDrop(ref, null)
  return (
    <div ref={ref} className="flex min-h-full flex-col pb-10">
      {children}
    </div>
  )
}

function useDocsTreeState(req: DocsRequest, docs: DocTree) {
  const registry = useContext(RegistryContext)
  const navigate = useNavigate()
  const create = useCreateDoc()
  const canWrite = ProjectPolicy.canWriteDocs(useProjectActor())
  const params = useParams({ strict: false })
  const activeId = Option.getOrNull(decodeDocId(params.id))
  const [toggled, setToggled] = useState<ReadonlyMap<DocId, boolean>>(new Map())
  const [renaming, setRenaming] = useState<DocsRenaming | null>(null)
  const [notice, setNotice] = useAtom(docsNotice(req))
  const opened = new Set(
    activeId === null
      ? []
      : [...ancestorsOf(docs, activeId).map((doc) => doc.id), activeId]
  )
  const isOpen = (id: DocId) => toggled.get(id) ?? opened.has(id)
  const open = (id: DocId) =>
    setToggled((current) => new Map(current).set(id, true))

  const showFailure = <A, E>(result: Result.AsyncResult<A, E>) => {
    if (Result.isFailure(result)) setNotice(describeCause(result.cause))
  }

  const tree: DocsTree & Readonly<{ notice: string | null }> = {
    req,
    docs,
    canWrite,
    activeId,
    renaming,
    notice,
    rename: setRenaming,
    submitRename: (id, typed) => {
      setNotice(null)
      const title = typed.trim()
      if (!isDocTitle(title)) {
        setRenaming({
          id,
          initial: typed,
          error: m.project_docs_title_invalid()
        })
        return
      }
      setRenaming(null)
      void fireMutation(registry, renameDoc({ req, id }), { title }).then(
        (result) => {
          if (Result.isFailure(result))
            setRenaming({
              id,
              initial: title,
              error: describeCause(result.cause)
            })
        }
      )
    },
    createDoc: (parentId) => {
      setNotice(null)
      if (parentId !== null) open(parentId)
      void create({ ...req.params, parentId })
    },
    move: (id, parentId) => {
      setNotice(null)
      if (parentId !== null) open(parentId)
      void fireMutation(registry, moveDoc({ req, id }), { parentId }).then(
        showFailure
      )
    },
    isOpen,
    toggle: (id) =>
      setToggled((current) => new Map(current).set(id, !isOpen(id))),
    left: (id) => {
      if (
        activeId !== null &&
        (activeId === id || descendantIds(docs, id).includes(activeId))
      )
        void navigate({
          to: "/orgs/$orgSlug/projects/$slug/docs",
          params: req.params
        })
    }
  }
  return tree
}
