import {
  dropTargetForElements,
  monitorForElements
} from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import { RegistryContext, useAtomValue } from "@effect/atom-react"
import { ProjectPolicy } from "@pp/access/policies"
import {
  ancestorFolders,
  DocId,
  parentFolder,
  type DocTree,
  type Project
} from "@pp/shared"
import { FilePlus2, FolderPlus } from "@pp/ui/icons"
import {
  SidebarBack,
  SidebarNote,
  SidebarPanelBody,
  SidebarPanelHeader,
  SidebarRowAction
} from "@pp/ui/sidebar"
import { Link, useNavigate, useParams } from "@tanstack/react-router"
import * as Option from "effect/Option"
import * as Result from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import { useContext, useEffect, useRef, useState, type RefObject } from "react"

import { fireMutation } from "@/api/viewMutation"
import {
  createDoc,
  createDocFolder,
  docsFor,
  docsRequest,
  moveDoc,
  moveDocFolder,
  type DocsRequest
} from "@/features/docs/atoms/docs"
import {
  dropData,
  readDragData,
  readDropFolder,
  type DraggedNode
} from "@/features/docs/components/docs-tree/docDrag"
import {
  DocsTreeContext,
  type DocsEditing,
  type DocsTree
} from "@/features/docs/components/docs-tree/docsTreeContext"
import { DocTreeItems } from "@/features/docs/components/docs-tree/DocTreeItem"
import {
  docPathIn,
  docTreeNodes,
  droppedPath,
  isWithin
} from "@/features/docs/lib/docTree"
import { pendingDocId } from "@/features/docs/lib/pendingDocId"
import { projectRequest } from "@/features/projects/atoms/projects"
import { ProjectContext } from "@/features/projects/hooks/useProject"
import { useProjectActor } from "@/hooks/useActor"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

const decodeDocId = Schema.decodeUnknownOption(DocId)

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
  const loaded = Result.isSuccess(result) ? result.value : null
  const tree = useDocsTreeState(req, loaded)
  const root = useRef<HTMLDivElement>(null)
  useRootDrop(root, tree.move)
  const nodes = loaded === null ? [] : docTreeNodes(loaded)
  const startCreate = (kind: "create-doc" | "create-folder") =>
    tree.edit({ kind, folder: null, initial: "", error: null })
  return (
    <DocsTreeContext value={tree}>
      <SidebarPanelHeader
        title={m.project_docs_title()}
        trailing={
          tree.canWrite ? (
            <span className="flex gap-0.5">
              <SidebarRowAction
                label={m.project_docs_new_doc()}
                onClick={() => startCreate("create-doc")}
              >
                <FilePlus2 />
              </SidebarRowAction>
              <SidebarRowAction
                label={m.project_docs_new_folder()}
                onClick={() => startCreate("create-folder")}
              >
                <FolderPlus />
              </SidebarRowAction>
            </span>
          ) : undefined
        }
      />
      <SidebarPanelBody label={m.project_docs_title()}>
        <div ref={root} className="flex min-h-full flex-col pb-10">
          {Result.isFailure(result) ? (
            <SidebarNote tone="error">
              {m.project_docs_load_error_title()}
            </SidebarNote>
          ) : null}
          <DocTreeItems nodes={nodes} folder={null} />
          {loaded !== null && nodes.length === 0 && tree.editing === null ? (
            <SidebarNote>{m.project_docs_empty()}</SidebarNote>
          ) : null}
          {tree.notice === null ? null : (
            <SidebarNote tone="error">{tree.notice}</SidebarNote>
          )}
        </div>
      </SidebarPanelBody>
    </DocsTreeContext>
  )
}

function useDocsTreeState(req: DocsRequest, loaded: DocTree | null) {
  const registry = useContext(RegistryContext)
  const navigate = useNavigate()
  const canWrite = ProjectPolicy.canWriteDocs(useProjectActor())
  const params = useParams({ strict: false })
  const activeId = Option.getOrNull(decodeDocId(params.id))
  const activePath =
    loaded?.docs.find((doc) => doc.id === activeId)?.path ?? null
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(
    new Map()
  )
  const [editing, setEditing] = useState<DocsEditing | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const creatingIn =
    editing !== null && editing.kind !== "rename" ? editing.folder : null
  const opened = new Set([
    ...(activePath === null ? [] : ancestorFolders(activePath)),
    ...(creatingIn === null ? [] : [...ancestorFolders(creatingIn), creatingIn])
  ])
  const docsPath = `/orgs/${req.params.orgSlug}/projects/${req.params.slug}/docs`
  const isOpen = (folder: string) => toggled.get(folder) ?? opened.has(folder)

  const retryWith =
    (retry: DocsEditing) =>
    <A, E>(result: Result.AsyncResult<A, E>) => {
      if (Result.isFailure(result))
        setEditing({ ...retry, error: describeCause(result.cause) })
      return Result.isSuccess(result) ? result.value : null
    }

  const submit = (current: DocsEditing, name: string) => {
    const retry = retryWith({ ...current, initial: name })
    setEditing(null)
    setNotice(null)
    const folder =
      current.kind === "rename"
        ? parentFolder(current.node.path)
        : current.folder
    const path = docPathIn(folder, name)
    if (path === null) {
      setEditing({
        ...current,
        initial: name,
        error: m.project_docs_name_invalid()
      })
      return
    }
    if (current.kind === "rename") {
      const node = current.node
      void (
        node.kind === "doc"
          ? fireMutation(registry, moveDoc({ req, id: node.id }), { path })
          : fireMutation(registry, moveDocFolder({ req, path: node.path }), {
              from: node.path,
              to: path
            })
      ).then(retry)
      return
    }
    if (current.kind === "create-folder") {
      void fireMutation(registry, createDocFolder(req), { path }).then(retry)
      return
    }
    void fireMutation(registry, createDoc(req), {
      payload: { path, content: "" },
      prediction: { id: pendingDocId() }
    })
      .then(retry)
      .then((created) => {
        if (created !== null) void navigate({ to: `${docsPath}/${created.id}` })
      })
  }

  const move = (node: DraggedNode, folder: string | null) => {
    const path = droppedPath(node, folder)
    if (path === null) return
    setNotice(null)
    const showFailure = <A, E>(result: Result.AsyncResult<A, E>) => {
      if (Result.isFailure(result)) setNotice(describeCause(result.cause))
    }
    if (node.id !== null)
      void fireMutation(registry, moveDoc({ req, id: node.id }), { path }).then(
        showFailure
      )
    else
      void fireMutation(registry, moveDocFolder({ req, path: node.path }), {
        from: node.path,
        to: path
      }).then(showFailure)
  }

  const tree: DocsTree &
    Readonly<{ notice: string | null; move: typeof move }> = {
    req,
    canWrite,
    activeId,
    editing,
    notice,
    move,
    edit: setEditing,
    submit,
    isOpen,
    toggle: (folder) =>
      setToggled((current) => new Map(current).set(folder, !isOpen(folder))),
    left: (path, kind) => {
      if (
        activePath !== null &&
        (kind === "doc" ? activePath === path : isWithin(activePath, path))
      )
        void navigate({ to: docsPath })
    }
  }
  return tree
}

function useRootDrop(
  ref: RefObject<HTMLDivElement | null>,
  move: (node: DraggedNode, folder: string | null) => void
) {
  const latest = useRef(move)
  useEffect(() => {
    latest.current = move
  })
  useEffect(() => {
    const element = ref.current
    if (element === null) return undefined
    const stopTarget = dropTargetForElements({
      element,
      getData: () => dropData(null),
      canDrop: ({ source }) => {
        const dragged = readDragData(source.data)
        return dragged !== null && droppedPath(dragged, null) !== null
      }
    })
    const stopMonitor = monitorForElements({
      onDrop: ({ source, location }) => {
        const dragged = readDragData(source.data)
        const [target] = location.current.dropTargets
        if (dragged === null || target === undefined) return
        Option.map(readDropFolder(target.data), (folder) =>
          latest.current(dragged, folder)
        )
      }
    })
    return () => {
      stopTarget()
      stopMonitor()
    }
  }, [ref])
}
