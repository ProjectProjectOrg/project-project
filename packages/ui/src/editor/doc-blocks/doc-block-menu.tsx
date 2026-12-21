import { $getNodeByKey, type LexicalEditor, type NodeKey } from "lexical"
import type { RefObject } from "react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from "../../components/dropdown-menu"
import { Copy, Link, Repeat, Ticket, Trash2 } from "../../components/icons"
import { keyLabelsFrom } from "../../lib/keyLabels"
import { BASIC_BLOCK_ICONS, type BasicBlockKind } from "../basic-blocks"
import { MAKE_TICKET_COMMAND } from "../make-ticket"
import { m } from "../messages"
import { basicLabel } from "../slash-menu/slash-menu-item"
import type { BlockSelection } from "./doc-block-selection"
import {
  $docBlocksInSelection,
  $duplicateDocBlocks,
  $removeDocBlocks,
  $turnDocBlocksInto,
  $editDocBlock
} from "./doc-blocks"

const TURN_INTO: ReadonlyArray<BasicBlockKind> = [
  "paragraph",
  "heading-1",
  "heading",
  "heading-3",
  "checklist",
  "bullet-list",
  "numbered-list",
  "quote",
  "callout",
  "toggle",
  "code"
]

// The menu a block's grip opens, for the blocks it selected.
export function DocBlockMenu({
  editor,
  selection,
  keys,
  anchor,
  onClose
}: Readonly<{
  editor: LexicalEditor
  selection: BlockSelection
  keys: ReadonlyArray<NodeKey> | null
  anchor: RefObject<HTMLButtonElement | null>
  onClose: () => void
}>) {
  const run = (action: () => void) => {
    editor.update(action)
    onClose()
  }
  const blocks = () => selection.$ordered()
  // A heading alone has a link: this page at its anchor (heading-anchors-
  // extension.ts gives it one as its id).
  const headingId =
    keys?.length === 1 ? editor.getElementByKey(keys[0])?.id : undefined
  const link = headingId
    ? `${location.origin}${location.pathname}#${headingId}`
    : null
  const labels = keyLabelsFrom(m)
  return (
    <DropdownMenu
      open={keys !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      {keys !== null && (
        <DropdownMenuContent
          anchor={anchor}
          side="bottom"
          align="start"
          className="w-56"
          finalFocus={false}
        >
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Repeat strokeWidth={1.75} />
              {m.editor_doc_block_turn_into()}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-52">
              {TURN_INTO.map((kind) => {
                const Icon = BASIC_BLOCK_ICONS[kind]
                return (
                  <DropdownMenuItem
                    key={kind}
                    onClick={() =>
                      run(() => {
                        $turnDocBlocksInto(editor, blocks(), kind)
                        selection.$select($docBlocksInSelection())
                      })
                    }
                  >
                    <Icon strokeWidth={1.75} />
                    {basicLabel(kind)}
                  </DropdownMenuItem>
                )
              })}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() =>
              run(() => selection.$select($duplicateDocBlocks(blocks())))
            }
          >
            <Copy strokeWidth={1.75} />
            {m.editor_block_menu_duplicate()}
            <DropdownMenuShortcut keys="mod+d" keyLabels={labels} />
          </DropdownMenuItem>
          {keys.length === 1 && (
            // The block's words become a ticket and its chip ends the line
            // (make-ticket.ts), as from the toolbar with nothing selected.
            // Only a doc that can make tickets handles the command.
            <DropdownMenuItem
              onClick={() => {
                run(() => {
                  selection.set([])
                  $getNodeByKey(keys[0])?.selectEnd()
                })
                editor.dispatchCommand(MAKE_TICKET_COMMAND, undefined)
              }}
            >
              <Ticket strokeWidth={1.75} />
              {m.editor_make_ticket()}
            </DropdownMenuItem>
          )}
          {link !== null && (
            <DropdownMenuItem
              onClick={() => {
                void navigator.clipboard.writeText(link)
                onClose()
              }}
            >
              <Link strokeWidth={1.75} />
              {m.editor_doc_block_copy_link()}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() =>
              run(() => {
                selection.set([])
                const next = $removeDocBlocks(blocks())
                if (next !== null) $editDocBlock(next)
              })
            }
          >
            <Trash2 strokeWidth={1.75} />
            {m.editor_doc_block_delete()}
          </DropdownMenuItem>
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  )
}
