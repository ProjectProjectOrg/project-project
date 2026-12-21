import { mergeRegister } from "@lexical/utils"
import { YCollabExtension } from "@lexical/y"
import {
  COMMAND_PRIORITY_CRITICAL,
  KEY_ENTER_COMMAND,
  defineExtension
} from "lexical"

// Yjs merges every edit made less than half a second apart into one undo
// step, so a paragraph typed in one go undoes all at once. Like the editor's
// own history, a new line or a caret moved elsewhere starts a new step.
export const CollabUndoStepsExtension = defineExtension({
  name: "@pp/collab-undo-steps",
  dependencies: [YCollabExtension],
  // The binding makes its undo manager when it starts, after registration.
  afterRegistration: (editor, _config, state) => {
    const undo =
      state.getDependency(YCollabExtension).output.collab.binding.undoManager
    if (undo === null) return () => {}
    return mergeRegister(
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        () => {
          undo.stopCapturing()
          return false
        },
        COMMAND_PRIORITY_CRITICAL
      ),
      editor.registerUpdateListener(({ dirtyElements, dirtyLeaves, tags }) => {
        if (tags.has("collaboration") || tags.has("historic")) return
        if (dirtyElements.size === 0 && dirtyLeaves.size === 0)
          undo.stopCapturing()
      })
    )
  }
})
