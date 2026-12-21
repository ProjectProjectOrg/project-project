import { $isListItemNode } from "@lexical/list"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  $isMentionNode,
  type MentionNode
} from "@pp/editor-schema/mentions/mention-node"
import type { MentionType } from "@pp/shared"
import {
  $getNodeByKey,
  $isLineBreakNode,
  $isParagraphNode,
  $isTextNode,
  type NodeKey
} from "lexical"
import { useEffect, useState } from "react"

import { MentionChip } from "./mention-chip"

export const MentionView = ({ node }: { node: MentionNode }) => (
  <EditorMention
    nodeKey={node.__key}
    type={node.__mentionType}
    id={node.__mentionId}
    label={node.__mentionLabel}
  />
)

// A ticket that is the only thing on its line (a paragraph or a list item,
// spaces aside) shows as its row; anywhere else it's a chip in the text.
export function $aloneOnLine(key: NodeKey) {
  const node = $getNodeByKey(key)
  const line = node?.getParent() ?? null
  if (!$isMentionNode(node) || node.__mentionType !== "ticket") return false
  if (!$isParagraphNode(line) && !$isListItemNode(line)) return false
  return line
    .getChildren()
    .every(
      (child) =>
        child.is(node) ||
        $isLineBreakNode(child) ||
        ($isTextNode(child) && child.getTextContent().trim() === "")
    )
}

// The mention as the editor draws it. Whether it's alone on its line
// changes as text is typed around it, without the mention itself changing,
// so it reads that after every update instead of when it was decorated.
function EditorMention({
  nodeKey,
  ...mention
}: Readonly<{
  nodeKey: NodeKey
  type: MentionType
  id: string
  label: string
}>) {
  const [editor] = useLexicalComposerContext()
  const read = () => editor.getEditorState().read(() => $aloneOnLine(nodeKey))
  const [alone, setAlone] = useState(read)
  useEffect(
    () =>
      editor.registerUpdateListener(({ editorState }) =>
        setAlone(editorState.read(() => $aloneOnLine(nodeKey)))
      ),
    [editor, nodeKey]
  )
  return <MentionChip {...mention} layout={alone ? "row" : "inline"} />
}
