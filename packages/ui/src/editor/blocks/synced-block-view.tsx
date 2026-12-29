import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  $isSyncedBlockNode,
  DETACH_SYNCED_BLOCK_COMMAND,
  type SyncedBlockMode,
  type SyncedBlockNode
} from "@pp/editor-schema/blocks/synced-block-node"
import {
  $createNodeSelection,
  $getNodeByKey,
  $setSelection,
  SKIP_DOM_SELECTION_TAG,
  type NodeKey
} from "lexical"
import { useCallback, useContext, useEffect, useId } from "react"

import {
  isInteractiveTarget,
  useDecoratorSelection
} from "../../editor/use-decorator-selection"
import { MarkdownSegment } from "../markdown"
import { useBlockLookup } from "./block-chrome"
import { EditorBlocksContext } from "./editor-blocks-context"
import {
  SourceRemovedNote,
  SyncedActions,
  SyncedChip,
  syncedChipLabel
} from "./synced-block"
import {
  splitLeadingHeading,
  syncedDisplayContent,
  syncedView,
  toggleTaskAtLine,
  SyncedView
} from "./synced-content"

const INTERACTIVE_SELECTOR = "a, button, input, label, [role=checkbox]"

export const SyncedBlockView = ({ node }: { node: SyncedBlockNode }) => (
  <SyncedBlock
    nodeKey={node.__key}
    blockType={node.__blockType}
    snapshot={node.__snapshot}
    mode={node.__mode}
  />
)

const CLICK_DISTANCE = 4

function SyncedBlock({
  nodeKey,
  blockType,
  snapshot,
  mode
}: Readonly<{
  nodeKey: NodeKey
  blockType: string
  snapshot: string
  mode: SyncedBlockMode
}>) {
  const [editor] = useLexicalComposerContext()
  const $removeBlock = useCallback(() => {
    const node = $getNodeByKey(nodeKey)
    if (node === null) return false
    node.selectPrevious()
    node.remove()
    return true
  }, [nodeKey])
  useDecoratorSelection(nodeKey, {
    interactive: INTERACTIVE_SELECTOR,
    onRemove: $removeBlock
  })
  const scope = useContext(EditorBlocksContext)
  const morphId = useId()
  const view = syncedView(useBlockLookup(), blockType, snapshot, mode)

  useEffect(() => {
    const element = editor.getElementByKey(nodeKey)
    if (element === null) return undefined
    let start: Readonly<{ x: number; y: number }> | null = null
    const press = (event: MouseEvent) => {
      if (isInteractiveTarget(event.target, INTERACTIVE_SELECTOR)) return
      start = { x: event.clientX, y: event.clientY }
      editor.update(() => $setSelection(null), {
        tag: SKIP_DOM_SELECTION_TAG,
        discrete: true
      })
    }
    const release = (event: MouseEvent) => {
      if (start === null) return
      const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y)
      start = null
      if (moved >= CLICK_DISTANCE || event.detail !== 1) return
      window.getSelection()?.removeAllRanges()
      editor.update(
        () => {
          const selection = $createNodeSelection()
          selection.add(nodeKey)
          $setSelection(selection)
        },
        { discrete: true }
      )
    }
    element.addEventListener("mousedown", press)
    element.addEventListener("mouseup", release)
    return () => {
      element.removeEventListener("mousedown", press)
      element.removeEventListener("mouseup", release)
    }
  }, [editor, nodeKey])

  if (SyncedView.$is("removed")(view)) {
    const { heading, rest } = splitLeadingHeading(view.content)
    return (
      <>
        {heading !== null && (
          <MarkdownSegment text={heading} morphId={`${morphId}-heading`} />
        )}
        <SourceRemovedNote />
        <MarkdownSegment text={rest} morphId={morphId} />
      </>
    )
  }

  const toggleTask =
    mode === "synced"
      ? (line: number) =>
          editor.update(() => {
            const node = $getNodeByKey(nodeKey)
            if ($isSyncedBlockNode(node))
              node.setSnapshot(toggleTaskAtLine(view.content, line))
          })
      : undefined

  return (
    <>
      <MarkdownSegment
        text={syncedDisplayContent(view, mode)}
        morphId={morphId}
        onToggleTask={toggleTask}
      />
      <SyncedChip label={syncedChipLabel(mode, view.definition.origin)}>
        {scope !== null && (
          <SyncedActions
            blocks={scope.blocks}
            definition={view.definition}
            mode={mode}
            onDetach={() =>
              editor.dispatchCommand(DETACH_SYNCED_BLOCK_COMMAND, {
                key: nodeKey,
                content: view.content
              })
            }
          />
        )}
      </SyncedChip>
    </>
  )
}
