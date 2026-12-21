import {
  $createListItemNode,
  $createListNode,
  $isListItemNode,
  $isListNode,
  CheckListExtension,
  type ListItemNode
} from "@lexical/list"
import {
  $copyNode,
  $getNodeByKey,
  $getSelection,
  $isParagraphNode,
  $isRangeSelection,
  $isRootNode,
  $isTextNode,
  COLLABORATION_TAG,
  HISTORIC_TAG,
  defineExtension,
  type LexicalEditor,
  type LexicalNode,
  type ParagraphNode
} from "lexical"

const TYPED_TASK_MARKER = /^\[([ xX])?\]\s$/

const $isNestedListHolder = (node: LexicalNode | null): node is ListItemNode =>
  $isListItemNode(node) &&
  !node.isEmpty() &&
  node.getChildren().every($isListNode)

const $nestedListsOf = (item: ListItemNode) => {
  const holders: Array<ListItemNode> = []
  let next = item.getNextSibling()
  while ($isNestedListHolder(next)) {
    holders.push(next)
    next = next.getNextSibling()
  }
  return holders
}

export function $convertToChecklistItem(item: ListItemNode, checked: boolean) {
  const list = item.getParent()
  if (!$isListNode(list)) return
  const nested = $nestedListsOf(item)
  const after = item.getNextSiblings().slice(nested.length)
  if (after.length > 0) {
    const rest = $copyNode(list)
    rest.append(...after)
    list.insertAfter(rest)
  }
  const previous = list.getPreviousSibling()
  const target =
    item.getPreviousSibling() === null &&
    $isListNode(previous) &&
    previous.getListType() === "check"
      ? previous
      : $createListNode("check")
  if (target !== previous) list.insertAfter(target)
  target.append(item, ...nested)
  item.setChecked(checked)
  if (list.isEmpty()) list.remove()
}

// A line of text becomes a task of the checklist right above it, or of a
// new one.
function $paragraphToChecklistItem(paragraph: ParagraphNode, checked: boolean) {
  const item = $createListItemNode(checked).append(...paragraph.getChildren())
  const previous = paragraph.getPreviousSibling()
  if ($isListNode(previous) && previous.getListType() === "check") {
    previous.append(item)
    paragraph.remove()
  } else paragraph.replace($createListNode("check").append(item))
  return item
}

// A marker opens a bullet or a top-level line of text.
function $markable(
  node: LexicalNode | null
): node is ListItemNode | ParagraphNode {
  if ($isParagraphNode(node)) return $isRootNode(node.getParent())
  const list = node?.getParent()
  return (
    $isListItemNode(node) &&
    $isListNode(list) &&
    list.getListType() === "bullet"
  )
}

function $typedTaskMarker(key: string, offset: number) {
  const text = $getNodeByKey(key)
  if (!$isTextNode(text) || text.hasFormat("code")) return null
  const item = text.getParent()
  if (!$markable(item) || item.getFirstChild() !== text) return null
  const match = TYPED_TASK_MARKER.exec(text.getTextContent().slice(0, offset))
  if (match === null) return null
  return { text, item, checked: match[1] === "x" || match[1] === "X" }
}

function $applyTypedTaskMarker(key: string, offset: number) {
  const marker = $typedTaskMarker(key, offset)
  if (marker === null) return
  const { text, checked } = marker
  const rest = text.getTextContent().slice(offset)
  let { item } = marker
  if ($isParagraphNode(item)) item = $paragraphToChecklistItem(item, checked)
  else $convertToChecklistItem(item, checked)
  if (rest === "") {
    text.remove()
    item.select(0, 0)
  } else {
    text.setTextContent(rest)
    text.select(0, 0)
  }
}

export function registerChecklistShortcut(editor: LexicalEditor) {
  return editor.registerUpdateListener(
    ({ tags, dirtyLeaves, editorState, prevEditorState }) => {
      if (tags.has(COLLABORATION_TAG) || tags.has(HISTORIC_TAG)) return
      if (editor.isComposing()) return
      const selection = editorState.read($getSelection)
      const previous = prevEditorState.read($getSelection)
      if (
        !$isRangeSelection(selection) ||
        !$isRangeSelection(previous) ||
        !selection.isCollapsed() ||
        selection.anchor.type !== "text"
      )
        return
      const { key, offset } = selection.anchor
      if (!dirtyLeaves.has(key)) return
      if (previous.anchor.key === key && previous.anchor.offset !== offset - 1)
        return
      if (editorState.read(() => $typedTaskMarker(key, offset)) === null) return
      editor.update(() => {
        $applyTypedTaskMarker(key, offset)
      })
    }
  )
}

export const ChecklistShortcutExtension = defineExtension({
  name: "@pp/checklist-shortcut",
  dependencies: [CheckListExtension],
  register: registerChecklistShortcut
})
