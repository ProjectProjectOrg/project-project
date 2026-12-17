import {
  draggable,
  dropTargetForElements
} from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import { useAtomSet } from "@effect/atom-react"
import type { DocId } from "@pp/shared"
import {
  DropdownMenuConfirmItem,
  DropdownMenuItem,
  DropdownMenuSeparator
} from "@pp/ui/dropdown-menu"
import {
  ChevronDown,
  ChevronRight,
  Plus,
  FileText,
  Pencil,
  Trash2
} from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { SidebarRow, SidebarRowAction, SidebarSubRows } from "@pp/ui/sidebar"
import { Link } from "@tanstack/react-router"
import { useEffect, useRef, useState, type RefObject } from "react"

import { deleteDoc } from "@/features/docs/atoms/docs"
import { DocContextMenu } from "@/features/docs/components/DocContextMenu"
import { DocPinItems } from "@/features/docs/components/DocPinItems"
import {
  dragData,
  readDraggedId
} from "@/features/docs/components/docs-tree/docDrag"
import { DocNameInput } from "@/features/docs/components/docs-tree/DocNameInput"
import {
  useDocsTree,
  type DocsTree
} from "@/features/docs/components/docs-tree/docsTreeContext"
import {
  canHaveSubpages,
  canMoveUnder,
  descendantIds,
  type DocNode
} from "@/features/docs/lib/docTree"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

export function DocTreeItems({
  nodes
}: Readonly<{ nodes: ReadonlyArray<DocNode> }>) {
  return nodes.map((node) => <DocTreeItem key={node.id} node={node} />)
}

function DocTreeItem({ node }: Readonly<{ node: DocNode }>) {
  const tree = useDocsTree()
  const ref = useRef<HTMLDivElement>(null)
  const over = useDocDrop(ref, node.id)
  useDocDrag(ref, node.id)
  const renaming = tree.renaming?.id === node.id ? tree.renaming : null
  return (
    <div
      ref={ref}
      className={cn(
        "rounded-lg transition-colors [corner-shape:var(--button-corner)]",
        over && "bg-active"
      )}
    >
      {renaming === null ? (
        <DocRow node={node} />
      ) : (
        <DocNameInput
          icon={<FileText />}
          label={m.project_docs_rename()}
          current={node.title}
          initial={renaming.initial}
          error={renaming.error}
          onSubmit={(title) => tree.submitRename(node.id, title)}
          onCancel={() => tree.rename(null)}
        />
      )}
      {node.children.length > 0 ? (
        <SidebarSubRows open={tree.isOpen(node.id)}>
          <DocTreeItems nodes={node.children} />
        </SidebarSubRows>
      ) : null}
    </div>
  )
}

function DocRow({ node }: Readonly<{ node: DocNode }>) {
  const tree = useDocsTree()
  const { orgSlug, slug } = useProjectRoute()
  const hasChildren = node.children.length > 0
  return (
    <DocContextMenu items={<DocMenuItems node={node} />}>
      <SidebarRow
        icon={<FileText />}
        label={node.title}
        active={tree.activeId === node.id}
        action={hasChildren ? <ToggleChildren node={node} /> : undefined}
        render={
          <Link
            to="/orgs/$orgSlug/projects/$slug/docs/$id"
            params={{ orgSlug, slug, id: node.id }}
          />
        }
      />
    </DocContextMenu>
  )
}

function ToggleChildren({ node }: Readonly<{ node: DocNode }>) {
  const tree = useDocsTree()
  const open = tree.isOpen(node.id)
  return (
    <SidebarRowAction
      label={
        open
          ? m.project_docs_collapse({ title: node.title })
          : m.project_docs_expand({ title: node.title })
      }
      aria-expanded={open}
      onClick={() => tree.toggle(node.id)}
    >
      {open ? <ChevronDown /> : <ChevronRight />}
    </SidebarRowAction>
  )
}

function DocMenuItems({ node }: Readonly<{ node: DocNode }>) {
  const tree = useDocsTree()
  return (
    <>
      {tree.canWrite ? (
        <>
          <DropdownMenuItem
            onClick={() =>
              tree.rename({ id: node.id, initial: node.title, error: null })
            }
          >
            <Pencil />
            {m.project_docs_rename()}
          </DropdownMenuItem>
          {canHaveSubpages(tree.docs, node.id) ? (
            <DropdownMenuItem onClick={() => tree.createDoc(node.id)}>
              <Plus />
              {m.project_docs_new_doc_here()}
            </DropdownMenuItem>
          ) : null}
        </>
      ) : null}
      <DocPinItems req={tree.req} id={node.id} title={node.title} />
      {tree.canWrite ? (
        <>
          <DropdownMenuSeparator />
          <DeleteDocItem node={node} />
        </>
      ) : null}
    </>
  )
}

function DeleteDocItem({ node }: Readonly<{ node: DocNode }>) {
  const tree = useDocsTree()
  const remove = useAtomSet(deleteDoc({ req: tree.req, id: node.id }), {
    mode: "promiseExit"
  })
  return (
    <DropdownMenuConfirmItem
      icon={<Trash2 />}
      label={m.project_docs_delete()}
      confirmLabel={
        node.children.length > 0
          ? m.project_docs_delete_doc_confirm_subpages()
          : m.project_docs_delete_doc_confirm()
      }
      busyLabel={m.project_docs_deleting()}
      describeError={describeCause}
      onConfirm={() => {
        const subpages = descendantIds(tree.docs, node.id)
        tree.left(node.id)
        return remove({ subpages })
      }}
    />
  )
}

function useLatest<A>(value: A) {
  const latest = useRef(value)
  useEffect(() => {
    latest.current = value
  })
  return latest
}

function useDocDrag(ref: RefObject<HTMLDivElement | null>, id: DocId) {
  const { canWrite } = useDocsTree()
  useEffect(() => {
    const element = ref.current
    if (element === null || !canWrite) return undefined
    return draggable({ element, getInitialData: () => dragData(id) })
  }, [ref, canWrite, id])
}

// Dropping a page here puts it under `parentId`. Only the innermost target
// under the pointer acts, so dropping onto a subpage doesn't also drop onto
// every page above it.
export function useDocDrop(
  ref: RefObject<HTMLDivElement | null>,
  parentId: DocId | null
) {
  const tree = useLatest<DocsTree>(useDocsTree())
  const [over, setOver] = useState(false)
  const { canWrite } = tree.current
  useEffect(() => {
    const element = ref.current
    if (element === null || !canWrite) return undefined
    const innermost = (targets: ReadonlyArray<{ element: Element }>) =>
      targets[0]?.element === element
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => {
        const dragged = readDraggedId(source.data)
        return (
          dragged !== null && canMoveUnder(tree.current.docs, dragged, parentId)
        )
      },
      onDragEnter: ({ location }) =>
        setOver(innermost(location.current.dropTargets)),
      onDropTargetChange: ({ location }) =>
        setOver(innermost(location.current.dropTargets)),
      onDragLeave: () => setOver(false),
      onDrop: ({ source, location }) => {
        setOver(false)
        const dragged = readDraggedId(source.data)
        if (dragged !== null && innermost(location.current.dropTargets))
          tree.current.move(dragged, parentId)
      }
    })
  }, [ref, canWrite, parentId, tree])
  return over
}
