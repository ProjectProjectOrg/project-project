import { useAtomSet } from "@effect/atom-react"
import type { DocSpaceRef, DocTree } from "@pp/shared"
import { Button } from "@pp/ui/button"
import {
  DropdownMenuConfirmItem,
  DropdownMenuItem,
  DropdownMenuSeparator
} from "@pp/ui/dropdown-menu"
import { ChevronRight, FileText, Pencil, Plus, Trash2 } from "@pp/ui/icons"
import { ItemLink } from "@pp/ui/item-link"
import { cn } from "@pp/ui/lib/utils"
import { listGridClassName, ListRow, ListRowTitle } from "@pp/ui/list-row"
import { Reveal } from "@pp/ui/reveal"
import { Link } from "@tanstack/react-router"
import * as Exit from "effect/Exit"
import { useRef } from "react"

import {
  deleteOrgDoc,
  docsNotice,
  orgDocsRequest
} from "@/features/docs/atoms/docs"
import { DocContextMenu } from "@/features/docs/components/DocContextMenu"
import { DocMoveItem } from "@/features/docs/components/DocMove"
import { DocPinItems } from "@/features/docs/components/DocPinItems"
import {
  useDocDrag,
  useDocDrop,
  useDraggedDoc
} from "@/features/docs/components/docs-tree/docDrag"
import { DocNameInput } from "@/features/docs/components/docs-tree/DocNameInput"
import {
  useDocTree,
  type DocTreeState
} from "@/features/docs/components/docs-tree/useDocTree"
import { useCreateDoc } from "@/features/docs/hooks/useCreateDoc"
import { useDocsProject } from "@/features/docs/hooks/useDocsProject"
import { docLink } from "@/features/docs/lib/docLink"
import {
  canHaveSubpages,
  canMoveUnder,
  childrenOf,
  descendantIds,
  docTreeNodes,
  visibleNodes,
  type DocNode
} from "@/features/docs/lib/docTree"
import { describeCause } from "@/lib/errorMessage"
import { formatRelative } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

export function DocTreeList({
  orgSlug,
  space,
  docs,
  shown,
  filtering,
  canWrite,
  now
}: Readonly<{
  orgSlug: string
  space: DocSpaceRef
  docs: DocTree
  shown: DocTree
  filtering: boolean
  canWrite: boolean
  now: number
}>) {
  const tree = useDocTree(orgSlug, docs, filtering)
  const dragged = useDraggedDoc(docs)
  return (
    <div
      className={cn(
        listGridClassName,
        "[--list-icon:3rem] [--list-lead-gap:0px] [--list-lead:0px]"
      )}
    >
      {visibleNodes(docTreeNodes(shown), tree.isOpen).map(({ node, depth }) => (
        <DocTreeRow
          key={node.id}
          node={node}
          depth={depth}
          space={space}
          tree={tree}
          canWrite={canWrite}
          now={now}
        />
      ))}
      {dragged !== null && canMoveUnder(docs, dragged, null) ? (
        <TopLevelDrop tree={tree} />
      ) : null}
    </div>
  )
}

function TopLevelDrop({ tree }: Readonly<{ tree: DocTreeState }>) {
  const ref = useRef<HTMLDivElement>(null)
  const over = useDocDrop(ref, null, tree, true)
  return (
    <div
      ref={ref}
      className={cn(
        "col-span-full grid h-10 place-items-center rounded-xl border border-dashed text-caption text-muted-foreground transition-colors [corner-shape:var(--button-corner)]",
        over && "bg-active text-foreground"
      )}
    >
      {m.project_docs_tree_top_level()}
    </div>
  )
}

function DocTreeRow({
  node,
  depth,
  space,
  tree,
  canWrite,
  now
}: Readonly<{
  node: DocNode
  depth: number
  space: DocSpaceRef
  tree: DocTreeState
  canWrite: boolean
  now: number
}>) {
  const ref = useRef<HTMLDivElement>(null)
  const project = useDocsProject()
  const createDoc = useCreateDoc()
  const renaming = tree.renaming?.id === node.id ? tree.renaming : null
  useDocDrag(ref, node.id, canWrite && renaming === null)
  const over = useDocDrop(ref, node.id, tree, canWrite)
  const subpages = childrenOf(tree.docs, node.id).length
  const canAdd = canWrite && canHaveSubpages(tree.docs, node.id)
  const addSubpage = () => {
    tree.open(node.id)
    createDoc({ orgSlug: tree.orgSlug, space, parentId: node.id })
  }
  return (
    <DocContextMenu
      items={
        <>
          {canWrite ? (
            <DropdownMenuItem
              onClick={() => tree.startRename(node.id, node.title)}
            >
              <Pencil />
              {m.project_docs_rename()}
            </DropdownMenuItem>
          ) : null}
          {canAdd ? (
            <DropdownMenuItem onClick={addSubpage}>
              <Plus />
              {m.project_docs_new_doc_here()}
            </DropdownMenuItem>
          ) : null}
          <DocMoveItem orgSlug={tree.orgSlug} doc={node} />
          <DocPinItems
            orgSlug={tree.orgSlug}
            id={node.id}
            title={node.title}
            space={space}
          />
          {canWrite ? (
            <>
              <DropdownMenuSeparator />
              <DeleteDocItem node={node} tree={tree} />
            </>
          ) : null}
        </>
      }
    >
      <ListRow
        ref={ref}
        style={{ "--list-pad-start": `${0.25 + depth * 1.5}rem` }}
        selected={over}
        link={
          renaming === null ? (
            <ItemLink
              aria-label={node.title}
              render={<Link {...docLink(tree.orgSlug, node.id, project)} />}
            />
          ) : undefined
        }
        status={
          <span className="pointer-events-none flex w-full items-center">
            {node.children.length === 0 || tree.allOpen ? (
              <span className="size-6 shrink-0" />
            ) : (
              <ToggleSubpages node={node} tree={tree} />
            )}
            <FileText
              className="ml-1 size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
            />
          </span>
        }
        title={
          renaming === null ? (
            <ListRowTitle>{node.title}</ListRowTitle>
          ) : (
            <DocNameInput
              label={m.project_docs_rename()}
              current={node.title}
              initial={renaming.initial}
              onSubmit={(title) => void tree.rename(node.id, title)}
              onCancel={tree.cancelRename}
            />
          )
        }
        trailing={
          renaming !== null && renaming.error !== null ? (
            <span role="alert" className="text-caption text-destructive">
              {renaming.error}
            </span>
          ) : (
            <span className="flex items-center gap-3 text-caption text-muted-foreground">
              {canAdd ? (
                <Reveal>
                  <Button
                    type="button"
                    variant="ghost"
                    size="square-6"
                    aria-label={m.project_docs_new_doc_here()}
                    onClick={addSubpage}
                  >
                    <Plus className="size-4" strokeWidth={1.75} />
                  </Button>
                </Reveal>
              ) : null}
              {subpages === 0 ? null : (
                <span className="tabular-nums">
                  {m.project_docs_subpage_count({ count: subpages })}
                </span>
              )}
              {node.updatedAt === null ? null : (
                <span>
                  {m.project_docs_home_edited({
                    when: formatRelative(node.updatedAt, now)
                  })}
                </span>
              )}
            </span>
          )
        }
      />
    </DocContextMenu>
  )
}

function ToggleSubpages({
  node,
  tree
}: Readonly<{ node: DocNode; tree: DocTreeState }>) {
  const open = tree.isOpen(node.id)
  return (
    <Button
      type="button"
      variant="ghost"
      size="square-6"
      aria-expanded={open}
      aria-label={
        open
          ? m.project_docs_collapse({ title: node.title })
          : m.project_docs_expand({ title: node.title })
      }
      onClick={() => tree.toggle(node.id)}
      className="pointer-events-auto"
    >
      <ChevronRight
        className={cn(
          "size-4 transition-transform duration-150 ease-standard",
          open && "rotate-90"
        )}
        strokeWidth={1.75}
      />
    </Button>
  )
}

function DeleteDocItem({
  node,
  tree
}: Readonly<{ node: DocNode; tree: DocTreeState }>) {
  const req = orgDocsRequest(tree.orgSlug)
  const setNotice = useAtomSet(docsNotice(req))
  const remove = useAtomSet(deleteOrgDoc({ req, id: node.id }), {
    mode: "promiseExit"
  })
  const subpages = descendantIds(tree.docs, node.id)
  return (
    <DropdownMenuConfirmItem
      icon={<Trash2 />}
      label={m.project_docs_delete()}
      confirmLabel={
        subpages.length > 0
          ? m.project_docs_delete_doc_confirm_subpages()
          : m.project_docs_delete_doc_confirm()
      }
      busyLabel={m.project_docs_deleting()}
      describeError={describeCause}
      onConfirm={async () => {
        const exit = await remove({ subpages })
        setNotice(Exit.isFailure(exit) ? describeCause(exit.cause) : null)
        return exit
      }}
    />
  )
}
