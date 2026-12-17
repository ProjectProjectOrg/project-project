import {
  draggable,
  dropTargetForElements
} from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import { useAtomSet } from "@effect/atom-react"
import type { DocId } from "@pp/shared"
import {
  DropdownMenu,
  DropdownMenuConfirmItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import {
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2
} from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { SidebarRow, SidebarRowAction, SidebarSubRows } from "@pp/ui/sidebar"
import { Link } from "@tanstack/react-router"
import { useEffect, useRef, useState, type RefObject } from "react"

import { deleteDoc, pinDoc } from "@/features/docs/atoms/docs"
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
      {node.children.length > 0 && tree.isOpen(node.id) ? (
        <SidebarSubRows>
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
    <SidebarRow
      icon={<FileText />}
      label={node.title}
      active={tree.activeId === node.id}
      action={
        hasChildren || tree.canWrite ? (
          <span className="flex">
            {hasChildren ? <ToggleChildren node={node} /> : null}
            {tree.canWrite ? <DocMenu node={node} /> : null}
          </span>
        ) : undefined
      }
      render={
        <Link
          to="/orgs/$orgSlug/projects/$slug/docs/$id"
          params={{ orgSlug, slug, id: node.id }}
        />
      }
    />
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

function DocMenu({ node }: Readonly<{ node: DocNode }>) {
  const tree = useDocsTree()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <SidebarRowAction
            label={m.project_docs_doc_actions({ title: node.title })}
          >
            <MoreHorizontal />
          </SidebarRowAction>
        }
      />
      <DropdownMenuContent align="start">
        <DropdownMenuItem
          onClick={() =>
            tree.rename({ id: node.id, initial: node.title, error: null })
          }
        >
          <Pencil />
          {m.project_docs_rename()}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => tree.createDoc(node.id)}>
          <FilePlus2 />
          {m.project_docs_new_doc_here()}
        </DropdownMenuItem>
        <PinDocItem node={node} />
        <DropdownMenuSeparator />
        <DeleteDocItem node={node} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function PinDocItem({ node }: Readonly<{ node: DocNode }>) {
  const tree = useDocsTree()
  const pin = useAtomSet(pinDoc({ req: tree.req, id: node.id }))
  return (
    <DropdownMenuItem onClick={() => pin({ pinned: !node.pinned })}>
      {node.pinned ? <PinOff /> : <Pin />}
      {node.pinned ? m.project_docs_unpin_home() : m.project_docs_pin_home()}
    </DropdownMenuItem>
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
      confirmLabel={m.project_docs_delete_doc_confirm({ title: node.title })}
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
