import {
  $createRangeSelection,
  $getRoot,
  $setSelection,
  type LexicalEditor
} from "lexical"

export const placeCaret = (editor: LexicalEditor, range: Range | null) => {
  editor.update(
    () => {
      if (range === null) {
        $getRoot().selectEnd()
        return
      }
      const selection = $createRangeSelection()
      selection.applyDOMRange(range)
      $setSelection(selection)
    },
    { discrete: true }
  )
  editor.focus(() => {
    const caret = window.getSelection()?.focusNode
    const around = caret instanceof Element ? caret : caret?.parentElement
    if (!(around instanceof HTMLElement)) return
    around.style.scrollMarginBlock = "25vh"
    around.scrollIntoView({ block: "nearest" })
    around.style.scrollMarginBlock = ""
  })
}
