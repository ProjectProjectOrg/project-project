import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine"
import {
  draggable,
  dropTargetForElements
} from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import { useAtomSet } from "@effect/atom-react"
import {
  DropdownMenu,
  DropdownMenuConfirmItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import {
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Trash2
} from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { SidebarRow, SidebarRowAction, SidebarSubRows } from "@pp/ui/sidebar"
import { Link } from "@tanstack/react-router"
import { useEffect, useRef, useState } from "react"

import { deleteDoc, deleteDocFolder } from "@/features/docs/atoms/docs"
import {
  dragData,
  dropData,
  readDragData
} from "@/features/docs/components/docs-tree/docDrag"
import { DocNameInput } from "@/features/docs/components/docs-tree/DocNameInput"
import { useDocsTree } from "@/features/docs/components/docs-tree/docsTreeContext"
import { droppedPath, type DocNode } from "@/features/docs/lib/docTree"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

export function DocTreeItems({
  nodes,
  folder
}: Readonly<{ nodes: ReadonlyArray<DocNode>; folder: string | null }>) {
  const tree = useDocsTree()
  const creating =
    tree.editing !== null &&
    tree.editing.kind !== "rename" &&
    tree.editing.folder === folder
      ? tree.editing
      : null
  return (
    <>
      {creating === null ? null : (
        <DocNameInput
          icon={creating.kind === "create-doc" ? <FileText /> : <Folder />}
          label={
            creating.kind === "create-doc"
              ? m.project_docs_new_doc()
              : m.project_docs_new_folder()
          }
          initial={creating.initial}
          error={creating.error}
          onSubmit={(name) => tree.submit(creating, name)}
          onCancel={() => tree.edit(null)}
        />
      )}
      {nodes.map((node) => (
        <DocTreeItem key={`${node.kind}:${node.path}`} node={node} />
      ))}
    </>
  )
}

function DocTreeItem({ node }: Readonly<{ node: DocNode }>) {
  const tree = useDocsTree()
  const ref = useRef<HTMLDivElement>(null)
  const over = useNodeDrag(ref, node)
  const renaming =
    tree.editing?.kind === "rename" &&
    tree.editing.node.kind === node.kind &&
    tree.editing.node.path === node.path
      ? tree.editing
      : null

  const row =
    renaming !== null ? (
      <DocNameInput
        icon={node.kind === "doc" ? <FileText /> : <Folder />}
        label={m.project_docs_rename()}
        initial={renaming.initial}
        error={renaming.error}
        onSubmit={(name) => tree.submit(renaming, name)}
        onCancel={() => tree.edit(null)}
      />
    ) : node.kind === "doc" ? (
      <DocRow node={node} />
    ) : (
      <FolderRow node={node} />
    )

  return (
    <div
      ref={ref}
      className={cn(
        "rounded-lg transition-colors [corner-shape:var(--button-corner)]",
        over && "bg-active"
      )}
    >
      {row}
      {node.kind === "folder" && tree.isOpen(node.path) ? (
        <SidebarSubRows>
          <DocTreeItems nodes={node.children} folder={node.path} />
        </SidebarSubRows>
      ) : null}
    </div>
  )
}

function DocRow({
  node
}: Readonly<{ node: Extract<DocNode, { kind: "doc" }> }>) {
  const tree = useDocsTree()
  const { orgSlug, slug } = useProjectRoute()
  return (
    <SidebarRow
      icon={<FileText />}
      label={node.name}
      active={tree.activeId === node.id}
      action={tree.canWrite ? <NodeMenu node={node} /> : undefined}
      render={
        <Link
          to="/orgs/$orgSlug/projects/$slug/docs/$id"
          params={{ orgSlug, slug, id: node.id }}
        />
      }
    />
  )
}

function FolderRow({
  node
}: Readonly<{ node: Extract<DocNode, { kind: "folder" }> }>) {
  const tree = useDocsTree()
  const open = tree.isOpen(node.path)
  return (
    <SidebarRow
      icon={open ? <FolderOpen /> : <Folder />}
      label={node.name}
      aria-expanded={open}
      onClick={() => tree.toggle(node.path)}
      action={tree.canWrite ? <NodeMenu node={node} /> : undefined}
    />
  )
}

function NodeMenu({ node }: Readonly<{ node: DocNode }>) {
  const tree = useDocsTree()
  const label =
    node.kind === "doc"
      ? m.project_docs_doc_actions({ name: node.name })
      : m.project_docs_folder_actions({ name: node.name })
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <SidebarRowAction label={label}>
            <MoreHorizontal />
          </SidebarRowAction>
        }
      />
      <DropdownMenuContent align="start">
        <DropdownMenuItem
          onClick={() =>
            tree.edit({ kind: "rename", node, initial: node.name, error: null })
          }
        >
          <Pencil />
          {m.project_docs_rename()}
        </DropdownMenuItem>
        {node.kind === "folder" ? (
          <>
            <DropdownMenuItem
              onClick={() =>
                tree.edit({
                  kind: "create-doc",
                  folder: node.path,
                  initial: "",
                  error: null
                })
              }
            >
              <FilePlus2 />
              {m.project_docs_new_doc_here()}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() =>
                tree.edit({
                  kind: "create-folder",
                  folder: node.path,
                  initial: "",
                  error: null
                })
              }
            >
              <FolderPlus />
              {m.project_docs_new_folder_here()}
            </DropdownMenuItem>
          </>
        ) : null}
        <DropdownMenuSeparator />
        {node.kind === "doc" ? (
          <DeleteDocItem node={node} />
        ) : (
          <DeleteFolderItem node={node} />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function DeleteDocItem({
  node
}: Readonly<{ node: Extract<DocNode, { kind: "doc" }> }>) {
  const tree = useDocsTree()
  const remove = useAtomSet(deleteDoc({ req: tree.req, id: node.id }), {
    mode: "promiseExit"
  })
  return (
    <DropdownMenuConfirmItem
      icon={<Trash2 />}
      label={m.project_docs_delete()}
      confirmLabel={m.project_docs_delete_doc_confirm({ name: node.name })}
      busyLabel={m.project_docs_deleting()}
      describeError={describeCause}
      onConfirm={() => {
        tree.left(node.path, "doc")
        return remove()
      }}
    />
  )
}

function DeleteFolderItem({
  node
}: Readonly<{ node: Extract<DocNode, { kind: "folder" }> }>) {
  const tree = useDocsTree()
  const remove = useAtomSet(
    deleteDocFolder({ req: tree.req, path: node.path }),
    { mode: "promiseExit" }
  )
  return (
    <DropdownMenuConfirmItem
      icon={<Trash2 />}
      label={m.project_docs_delete()}
      confirmLabel={m.project_docs_delete_folder_confirm({ name: node.name })}
      busyLabel={m.project_docs_deleting()}
      describeError={describeCause}
      onConfirm={() => {
        tree.left(node.path, "folder")
        return remove()
      }}
    />
  )
}

function useNodeDrag(
  ref: React.RefObject<HTMLDivElement | null>,
  node: DocNode
) {
  const tree = useDocsTree()
  const [over, setOver] = useState(false)
  const { canWrite } = tree
  const kind = node.kind
  const path = node.path
  const id = node.kind === "doc" ? node.id : null
  useEffect(() => {
    const element = ref.current
    if (element === null || !canWrite) return undefined
    return combine(
      draggable({
        element,
        getInitialData: () => dragData({ kind, path, id })
      }),
      kind === "folder"
        ? dropTargetForElements({
            element,
            getData: () => dropData(path),
            canDrop: ({ source }) => {
              const dragged = readDragData(source.data)
              return dragged !== null && droppedPath(dragged, path) !== null
            },
            onDragEnter: ({ location }) =>
              setOver(location.current.dropTargets[0]?.element === element),
            onDropTargetChange: ({ location }) =>
              setOver(location.current.dropTargets[0]?.element === element),
            onDragLeave: () => setOver(false),
            onDrop: () => setOver(false)
          })
        : () => undefined
    )
  }, [ref, canWrite, kind, path, id])
  return over
}
