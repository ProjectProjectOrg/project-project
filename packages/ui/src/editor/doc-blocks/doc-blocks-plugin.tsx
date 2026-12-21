import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { useLexicalEditable } from "@lexical/react/useLexicalEditable"
import { useEffect, useMemo } from "react"

import { DocBlockHandle } from "./doc-block-handle"
import { createBlockSelection } from "./doc-block-selection"

// A doc's blocks as Notion has them: a handle on each to add, drag and
// change it, and Escape to select blocks and act on them from the keyboard.
export function DocBlocksPlugin() {
  const [editor] = useLexicalComposerContext()
  const editable = useLexicalEditable()
  const selection = useMemo(() => createBlockSelection(editor), [editor])
  useEffect(
    () => (editable ? selection.register() : undefined),
    [editable, selection]
  )
  return editable ? (
    <DocBlockHandle editor={editor} selection={selection} />
  ) : null
}
