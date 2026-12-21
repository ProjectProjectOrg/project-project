import { $dfs, mergeRegister } from "@lexical/utils"
import {
  $createFootnoteNode,
  $createFootnoteRefNode,
  $isFootnoteNode,
  $isFootnoteRefNode,
  FootnoteExtension,
  FootnoteNode,
  FootnoteRefNode,
  footnoteId
} from "@pp/editor-schema/footnote-node"
import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  defineExtension,
  type LexicalEditor
} from "lexical"

// The doc's footnote references and notes, in reading order.
const $footnotes = () =>
  $dfs().flatMap(({ node }) =>
    $isFootnoteRefNode(node) || $isFootnoteNode(node)
      ? [
          {
            key: node.getKey(),
            id: footnoteId(node.getLabel()),
            label: node.getLabel(),
            ref: $isFootnoteRefNode(node)
          }
        ]
      : []
  )

// A reference at the caret, under the first free number, against the word
// before it (the space "/footnote" was typed after goes), and its note at
// the end of the doc, with the caret in it.
export function $insertFootnote() {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return
  const { anchor } = selection
  const before = anchor.getNode().getTextContent()[anchor.offset - 1]
  if (selection.isCollapsed() && anchor.type === "text" && before === " ")
    selection.deleteCharacter(true)
  const used = new Set($footnotes().map((footnote) => footnote.id))
  let number = 1
  while (used.has(String(number))) number++
  selection.insertNodes([$createFootnoteRefNode(String(number))])
  const note = $createParagraphNode()
  $getRoot().append($createFootnoteNode(String(number)).append(note))
  note.select()
}

// Numbers the references by their first appearance, as GitHub does, and
// each note by its reference; a note nothing references keeps its label.
function renumber(editor: LexicalEditor) {
  const footnotes = editor.getEditorState().read($footnotes)
  const numbers = new Map<string, number>()
  for (const { id, ref } of footnotes)
    if (ref && !numbers.has(id)) numbers.set(id, numbers.size + 1)
  for (const { key, id, label, ref } of footnotes) {
    const element = editor.getElementByKey(key)
    const number = numbers.get(id)
    const target = ref
      ? element
      : element?.querySelector(":scope > [data-footnote-marker]")
    const text =
      number === undefined ? label : ref ? String(number) : `${number}.`
    if (target && target.textContent !== text) target.textContent = text
  }
}

const jumpTo = (root: HTMLElement, selector: string) => {
  const target = root.querySelector(selector)
  if (target === null) return false
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  target.scrollIntoView({
    behavior: reduced ? "auto" : "smooth",
    block: "center"
  })
  return true
}

// A reference scrolls to its note; a note's number back to the reference.
export const FootnoteEditingExtension = defineExtension({
  name: "@pp/footnote-editing",
  dependencies: [FootnoteExtension],
  register: (editor) => {
    const onClick = (event: MouseEvent) => {
      const root = editor.getRootElement()
      if (root === null || event.button !== 0) return
      if (!(event.target instanceof HTMLElement)) return
      const ref = event.target.closest<HTMLElement>("[data-footnote-ref]")
      const marker = event.target.closest("[data-footnote-marker]")
      const note = marker?.parentElement?.dataset.footnote
      const jumped =
        ref === null
          ? note !== undefined &&
            jumpTo(root, `[data-footnote-ref="${CSS.escape(note)}"]`)
          : jumpTo(
              root,
              `[data-footnote="${CSS.escape(ref.dataset.footnoteRef ?? "")}"]`
            )
      if (jumped) event.preventDefault()
    }
    const onChange = () => renumber(editor)
    return mergeRegister(
      editor.registerMutationListener(FootnoteRefNode, onChange, {
        skipInitialization: false
      }),
      editor.registerMutationListener(FootnoteNode, onChange, {
        skipInitialization: false
      }),
      editor.registerRootListener((root, previous) => {
        previous?.removeEventListener("click", onClick)
        root?.addEventListener("click", onClick)
      })
    )
  }
})
