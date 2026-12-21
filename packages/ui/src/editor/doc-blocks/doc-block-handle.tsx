import { useSignalValue } from "@lexical/react/useExtensionSignalValue"
import { useLexicalEditable } from "@lexical/react/useLexicalEditable"
import { $getNodeByKey, type LexicalEditor, type NodeKey } from "lexical"
import { useRef, useState } from "react"
import { createPortal } from "react-dom"

import { Button } from "../../components/button"
import { GripVertical, Plus } from "../../components/icons"
import { TooltipGroupTrigger } from "../../components/tooltip"
import { cn } from "../../lib/utils"
import { m } from "../messages"
import { DocBlockMenu } from "./doc-block-menu"
import { $lineBelowDocBlock, $placeDocBlocks } from "./doc-blocks"
import type { DocBlocks } from "./doc-blocks-extension"
import { useDocBlockDrag } from "./use-doc-block-drag"

export function DocBlockHandle({
  editor,
  blocks
}: Readonly<{ editor: LexicalEditor; blocks: DocBlocks }>) {
  const { selection, pin } = blocks
  const editable = useLexicalEditable()
  const hovered = useSignalValue(blocks.hovered)
  const [menu, setMenu] = useState<ReadonlyArray<NodeKey> | null>(null)
  const gripRef = useRef<HTMLButtonElement>(null)
  const host = editor.getRootElement()?.parentElement ?? null
  const drag = useDocBlockDrag({ editor, host, selection, pin })

  if (host === null || !editable) return null

  const addBelow = (above: boolean) => {
    if (hovered === null) return
    const key = hovered.key
    editor.update(() => {
      const block = $getNodeByKey(key)
      if (block === null) return
      selection.set([])
      const line = $lineBelowDocBlock(block)
      if (above) $placeDocBlocks([line], block, "before")
      line.selectStart().insertText("/")
    })
    editor.focus()
  }

  const openMenu = () => {
    if (hovered === null) return
    const key = hovered.key
    const keys = selection.keys().includes(key) ? selection.keys() : [key]
    editor.update(() => {
      const blocks = keys
        .map((k) => $getNodeByKey(k))
        .filter((node) => node !== null)
      selection.$select(blocks)
    })
    editor.getRootElement()?.focus({ preventScroll: true })
    pin(true)
    setMenu(keys)
  }

  const shown = hovered
  return createPortal(
    <>
      {shown !== null && (
        <div
          data-doc-block-handle=""
          className={cn(
            "pointer-events-auto absolute z-10 flex items-center gap-px motion-safe:transition-[top] motion-safe:duration-75",
            drag.active() && "pointer-events-none opacity-0"
          )}
          style={{ top: shown.top, left: shown.left }}
        >
          <TooltipGroupTrigger
            tooltip={m.editor_doc_block_add_tooltip()}
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                tabIndex={-1}
                aria-label={m.editor_doc_block_add_tooltip()}
                className="h-6 w-5.5 [&_svg]:size-4"
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => addBelow(event.altKey)}
              />
            }
          >
            <Plus strokeWidth={1.75} />
          </TooltipGroupTrigger>
          <TooltipGroupTrigger
            tooltip={m.editor_doc_block_grip_tooltip()}
            disabled={menu !== null}
            render={
              <Button
                ref={gripRef}
                type="button"
                variant="ghost"
                size="icon-xs"
                tabIndex={-1}
                aria-label={m.editor_doc_block_grip_tooltip()}
                aria-haspopup="menu"
                aria-expanded={menu !== null}
                className="h-6 w-5 cursor-grab touch-none [&_svg]:size-4"
                onMouseDown={(event) => event.preventDefault()}
                onPointerDown={(event) =>
                  drag.start(event, shown.key, () => openMenu())
                }
              />
            }
          >
            <GripVertical strokeWidth={1.75} />
          </TooltipGroupTrigger>
        </div>
      )}
      {drag.indicator !== null && (
        <div
          aria-hidden
          className="pointer-events-none absolute z-10 h-0.5 rounded-full bg-state-info"
          style={{
            top: drag.indicator.top - 1,
            left: drag.indicator.left,
            width: drag.indicator.width
          }}
        />
      )}
      <DocBlockMenu
        editor={editor}
        selection={selection}
        keys={menu}
        anchor={gripRef}
        onClose={() => {
          setMenu(null)
          pin(false)
          editor.getRootElement()?.focus({ preventScroll: true })
        }}
      />
    </>,
    host
  )
}
