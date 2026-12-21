import { mergeRegister } from "@lexical/utils"
import {
  $isDetailsNode,
  DetailsExtension,
  DetailsNode
} from "@pp/editor-schema/details-node"
import {
  $createTextNode,
  $getNearestNodeFromDOMNode,
  $getSelection,
  $isParagraphNode,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_LOW,
  INSERT_PARAGRAPH_COMMAND,
  ParagraphNode,
  TextNode,
  defineExtension,
  type LexicalEditor,
  type LexicalNode
} from "lexical"

import { m } from "./messages"

const setOpen = (element: HTMLElement, open: boolean) => {
  element.toggleAttribute("data-open", open)
  element
    .querySelector(":scope > [data-details-toggle]")
    ?.setAttribute("aria-expanded", String(open))
}

// Enter on an empty last line leaves the toggle, taking the line along, as
// it leaves a list. Not on the summary: that's the line a body starts from.
function $leaveToggle() {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false
  const line = selection.anchor.getNode()
  const toggle = line.getParent()
  if (!$isParagraphNode(line) || !line.isEmpty() || !$isDetailsNode(toggle))
    return false
  if (line.getNextSibling() !== null || line.getIndexWithinParent() === 0)
    return false
  toggle.insertAfter(line)
  line.selectStart()
  return true
}

// The toggles the caret is in the body of: shown, so what's typed is seen.
const $togglesAroundCaret = (editor: LexicalEditor) => {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return []
  const opened: Array<HTMLElement> = []
  let child = selection.anchor.getNode()
  for (const parent of child.getParents()) {
    if ($isDetailsNode(parent) && child.getIndexWithinParent() > 0) {
      const element = editor.getElementByKey(parent.getKey())
      if (element !== null) opened.push(element)
    }
    child = parent
  }
  return opened
}

// Closing a toggle with the caret in its body moves the caret to its
// summary, where it can still be seen.
function $leaveBody(element: HTMLElement) {
  const toggle = $getNearestNodeFromDOMNode(element)
  const selection = $getSelection()
  if (!$isDetailsNode(toggle) || !$isRangeSelection(selection)) return
  const anchor = selection.anchor.getNode()
  const summary = toggle.getFirstChild()
  if (!toggle.isParentOf(anchor) || summary === null) return
  if (summary.is(anchor) || summary.isParentOf(anchor)) return
  summary.selectEnd()
}

// A toggle's summary is saved as plain text (details-node.ts), so it holds
// only plain text: formatting, links and chips become their words.
const $isSummary = (node: LexicalNode | null) =>
  $isParagraphNode(node) &&
  $isDetailsNode(node.getParent()) &&
  node.getIndexWithinParent() === 0

function $plainText(node: TextNode) {
  if (node.getFormat() !== 0) node.setFormat(0)
  if (node.getStyle() !== "") node.setStyle("")
}

function $plainSummary(summary: ParagraphNode) {
  if (!$isSummary(summary)) return
  for (const child of summary.getChildren()) {
    if ($isTextNode(child) && child.getType() === "text") $plainText(child)
    else if (!$isTextNode(child))
      child.replace(
        $createTextNode(child.getTextContent().replaceAll("\n", " "))
      )
  }
}

// A toggle starts closed; its chevron opens and closes it, on this screen
// only.
export const DetailsEditingExtension = defineExtension({
  name: "@pp/details-editing",
  dependencies: [DetailsExtension],
  register: (editor) => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return
      const button = event.target.closest("[data-details-toggle]")
      const toggle = button?.parentElement
      if (!toggle?.classList.contains("details")) return
      event.preventDefault()
      const open = !toggle.hasAttribute("data-open")
      setOpen(toggle, open)
      if (!open) editor.update(() => $leaveBody(toggle))
    }
    return mergeRegister(
      editor.registerNodeTransform(ParagraphNode, $plainSummary),
      editor.registerNodeTransform(TextNode, (node) => {
        if ($isSummary(node.getParent())) $plainText(node)
      }),
      editor.registerCommand(
        INSERT_PARAGRAPH_COMMAND,
        $leaveToggle,
        COMMAND_PRIORITY_LOW
      ),
      editor.registerMutationListener(
        DetailsNode,
        (mutations) => {
          for (const [key, mutation] of mutations) {
            if (mutation !== "created") continue
            const button = editor
              .getElementByKey(key)
              ?.querySelector(":scope > [data-details-toggle]")
            button?.setAttribute("role", "button")
            button?.setAttribute("aria-label", m.editor_toggle_aria())
            button?.setAttribute("aria-expanded", "false")
          }
        },
        { skipInitialization: false }
      ),
      editor.registerUpdateListener(({ editorState }) => {
        for (const element of editorState.read(() =>
          $togglesAroundCaret(editor)
        ))
          if (!element.hasAttribute("data-open")) setOpen(element, true)
      }),
      editor.registerRootListener((root, previous) => {
        previous?.removeEventListener("pointerdown", onPointerDown)
        root?.addEventListener("pointerdown", onPointerDown)
      })
    )
  }
})
