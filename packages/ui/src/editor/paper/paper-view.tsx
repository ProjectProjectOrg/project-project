import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  $isPaperNode,
  type PaperNode
} from "@pp/editor-schema/paper/paper-node"
import { $getNodeByKey, type NodeKey } from "lexical"
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent
} from "react"

import { DropdownMenuItem } from "../../components/dropdown-menu"
import { Pencil } from "../../components/icons"
import { Input } from "../../components/input"
import { useDecoratorSelection } from "../../editor/use-decorator-selection"
import { cn } from "../../lib/utils"
import { EmbedMenu } from "../embed-menu"
import { m } from "../messages"
import { PaperChip } from "./paper-chip"

const INTERACTIVE_SELECTOR = "a, button, input, [data-paper-action]"

export const PaperView = ({ node }: { node: PaperNode }) => (
  <PaperSelectable
    nodeKey={node.getKey()}
    url={node.__url}
    label={node.__label}
  />
)

function PaperSelectable({
  nodeKey,
  url,
  label
}: {
  nodeKey: NodeKey
  url: string
  label: string
}) {
  const [editor] = useLexicalComposerContext()
  const resolvedLabel = label.trim() || m.editor_paper_default_name()
  const [editing, setEditing] = useState(false)
  const { isSelected, select, remove, selectOnPointer } = useDecoratorSelection(
    nodeKey,
    { interactive: INTERACTIVE_SELECTOR, removable: !editing }
  )
  const [draft, setDraft] = useState(resolvedLabel)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editing) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editing])

  const commitLabel = useCallback(() => {
    const next = draft.trim() || m.editor_paper_default_name()
    editor.update(() => {
      const node = $getNodeByKey(nodeKey)
      if ($isPaperNode(node)) node.setLabel(next)
    })
    setEditing(false)
  }, [draft, editor, nodeKey])

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.key === "Enter") {
      event.preventDefault()
      commitLabel()
    } else if (event.key === "Escape") {
      event.preventDefault()
      setDraft(resolvedLabel)
      setEditing(false)
    }
  }

  const startEditing = () => {
    select()
    setDraft(resolvedLabel)
    setEditing(true)
  }

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- a press selects the embed; the arrow keys select it from the keyboard
    <span
      className="inline-chip inline-block max-w-full"
      onMouseDown={selectOnPointer}
    >
      <span
        data-paper-selected={isSelected ? "true" : undefined}
        className={cn(
          "group/hitbox relative my-0.5 inline-flex max-w-full rounded-[10px] align-middle transition-shadow duration-150 [--chip-shift:0px] [corner-shape:var(--button-corner)] focus-within:z-20 hover:z-20",
          isSelected ? "z-20" : "z-0 ring-0 ring-transparent"
        )}
      >
        {editing ? (
          <Input
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitLabel}
            onKeyDown={handleInputKeyDown}
            onMouseDown={(event) => event.stopPropagation()}
            maxLength={200}
            aria-label={m.editor_paper_name_input_label()}
            className="max-w-[50vw]"
            style={{
              width: `${Math.min(Math.max(draft.length + 1, 12), 40)}ch`
            }}
          />
        ) : (
          <EmbedMenu
            url={url}
            openLabel={m.editor_paper_open()}
            onRemove={remove}
            action={
              <DropdownMenuItem
                onClick={() => requestAnimationFrame(startEditing)}
              >
                <Pencil />
                {m.editor_embed_rename()}
              </DropdownMenuItem>
            }
          >
            <PaperChip url={url} label={resolvedLabel} />
          </EmbedMenu>
        )}
      </span>
    </span>
  )
}
