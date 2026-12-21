import {
  getExtensionDependencyFromEditor,
  signal,
  type Signal
} from "@lexical/extension"
import { ReactExtension } from "@lexical/react/ReactExtension"
import { mergeRegister } from "@lexical/utils"
import { configExtension, defineExtension } from "lexical"

import { DocBlockHandle } from "./doc-block-handle"
import { trackHover, type HoveredBlock } from "./doc-block-hover"
import { createBlockSelection } from "./doc-block-selection"

export type DocBlocks = Readonly<{
  selection: ReturnType<typeof createBlockSelection>
  // The block the handle is on, and where it sits in the editor's parent.
  hovered: Signal<HoveredBlock | null>
  // Holds the handle still, or lets it go: while a block drags or its menu
  // is open, it stays on that block.
  pin: (pinned: boolean) => void
}>

// A doc's blocks as Notion has them: a handle on each to add, drag and
// change it, and Escape to select blocks and act on them from the keyboard.
export const DocBlocksExtension = defineExtension({
  name: "@pp/doc-blocks",
  dependencies: [
    configExtension(ReactExtension, {
      decorators: [
        ({ context: [editor] }) => (
          <DocBlockHandle
            editor={editor}
            blocks={
              getExtensionDependencyFromEditor(editor, DocBlocksExtension)
                .output
            }
          />
        )
      ]
    })
  ],
  build: (editor) => {
    const pinned = signal(false)
    return {
      selection: createBlockSelection(editor),
      hovered: signal<HoveredBlock | null>(null),
      pinned,
      pin: (on: boolean) => {
        pinned.value = on
      }
    } satisfies DocBlocks & Readonly<{ pinned: Signal<boolean> }>
  },
  register: (editor, _config, state) => {
    const { selection, hovered, pinned } = state.getOutput()
    let stopHover: (() => void) | undefined
    return mergeRegister(
      selection.register(),
      editor.registerRootListener((root) => {
        stopHover?.()
        stopHover =
          root === null ? undefined : trackHover(editor, root, hovered, pinned)
      }),
      () => stopHover?.()
    )
  }
})
