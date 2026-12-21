import { $createCodeNode } from "@lexical/code-core"
import { INSERT_HORIZONTAL_RULE_COMMAND } from "@lexical/extension"
import {
  INSERT_CHECK_LIST_COMMAND,
  INSERT_ORDERED_LIST_COMMAND,
  INSERT_UNORDERED_LIST_COMMAND
} from "@lexical/list"
import {
  $createHeadingNode,
  $createQuoteNode,
  $isQuoteNode
} from "@lexical/rich-text"
import { $setBlocksType } from "@lexical/selection"
import { INSERT_TABLE_COMMAND } from "@lexical/table"
import {
  $createCalloutNode,
  $isCalloutNode
} from "@pp/editor-schema/callout-node"
import { DetailsNode, $isDetailsNode } from "@pp/editor-schema/details-node"
import {
  $copyNode,
  $create,
  $createParagraphNode,
  $getSelection,
  $isParagraphNode,
  $isRangeSelection,
  type LexicalEditor
} from "lexical"

import {
  ChevronRight,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Info,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  NotebookPen,
  Pilcrow,
  SquareCode,
  Table2,
  TextCursorInput,
  TextQuote,
  type IconType
} from "../components/icons"
import { $insertFootnote } from "./footnote-editing-extension"
import { $createHintNode } from "./hint-node"

/*
 * The editor's basic blocks: the Markdown block types the slash menu and
 * the formatting toolbar both offer, their icons, and how to turn the
 * selection into one.
 */

export type BasicBlockKind =
  | "paragraph"
  | "heading-1"
  | "heading"
  | "heading-3"
  | "heading-4"
  | "heading-5"
  | "heading-6"
  | "checklist"
  | "bullet-list"
  | "numbered-list"
  | "code"
  | "quote"
  | "callout"
  | "toggle"
  | "divider"
  | "table"
  | "footnote"
  // A template's {{hint}} placeholder (block definitions only).
  | "hint"

// Every basic block a document can hold, in menu order (not the hint).
export const BASIC_BLOCK_KINDS: ReadonlyArray<BasicBlockKind> = [
  "paragraph",
  "heading-1",
  "heading",
  "heading-3",
  "heading-4",
  "heading-5",
  "heading-6",
  "checklist",
  "bullet-list",
  "numbered-list",
  "code",
  "quote",
  "callout",
  "toggle",
  "divider",
  "table",
  "footnote"
]

export const BASIC_BLOCK_ICONS: Readonly<Record<BasicBlockKind, IconType>> = {
  paragraph: Pilcrow,
  "heading-1": Heading1,
  heading: Heading2,
  "heading-3": Heading3,
  "heading-4": Heading4,
  "heading-5": Heading5,
  "heading-6": Heading6,
  checklist: ListTodo,
  "bullet-list": List,
  "numbered-list": ListOrdered,
  code: SquareCode,
  quote: TextQuote,
  callout: Info,
  toggle: ChevronRight,
  divider: Minus,
  table: Table2,
  footnote: NotebookPen,
  hint: TextCursorInput
}

const HEADING_TAGS = {
  "heading-1": "h1",
  heading: "h2",
  "heading-3": "h3",
  "heading-4": "h4",
  "heading-5": "h5",
  "heading-6": "h6"
} as const satisfies Readonly<
  Record<string, Parameters<typeof $createHeadingNode>[0]>
>

// Back to plain paragraphs, lifted out of any quote around them.
function $toParagraphs() {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return
  const paragraphs: ReturnType<typeof $createParagraphNode>[] = []
  $setBlocksType(selection, () => {
    const paragraph = $createParagraphNode()
    paragraphs.push(paragraph)
    return paragraph
  })
  for (const paragraph of paragraphs) {
    paragraph.setIndent(0)
    let parent = paragraph.getParent()
    while ($isQuoteNode(parent)) {
      const after = paragraph.getNextSiblings()
      if (after.length > 0)
        parent.insertAfter($copyNode(parent).append(...after))
      parent.insertAfter(paragraph)
      if (parent.isEmpty()) parent.remove()
      parent = paragraph.getParent()
    }
  }
}

// The selected lines, moved into a new callout.
function $wrapInCallout() {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return
  const lines = [
    ...new Set(selection.getNodes().map((node) => node.getTopLevelElement()))
  ].filter((line) => line !== null)
  const [first] = lines
  if (first === undefined || lines.some($isCalloutNode)) return
  const callout = $createCalloutNode()
  first.insertBefore(callout)
  callout.append(...lines)
}

// The selected lines, moved into a new toggle: the first one its summary
// (an empty one when it isn't a line of text), the rest under it.
function $wrapInToggle() {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return
  const lines = [
    ...new Set(selection.getNodes().map((node) => node.getTopLevelElement()))
  ].filter((line) => line !== null)
  const [first] = lines
  if (first === undefined || lines.some($isDetailsNode)) return
  const toggle = $create(DetailsNode)
  first.insertBefore(toggle)
  if (!$isParagraphNode(first)) toggle.append($createParagraphNode())
  toggle.append(...lines)
}

// A {{hint}} with its words selected, so typing replaces them.
function $insertHint(text: string) {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return
  const hint = $createHintNode(`{{${text}}}`)
  selection.insertNodes([hint])
  hint.select(2, text.length + 2)
}

// Turns the selection into `kind` (or inserts it: a divider, a table, a
// hint). `hintText` is the hint's placeholder words.
export function $insertBasicBlock(
  editor: LexicalEditor,
  kind: BasicBlockKind,
  hintText = ""
) {
  const selection = $getSelection()
  switch (kind) {
    case "paragraph":
      $toParagraphs()
      return
    case "heading-1":
    case "heading":
    case "heading-3":
    case "heading-4":
    case "heading-5":
    case "heading-6":
      if ($isRangeSelection(selection))
        $setBlocksType(selection, () => $createHeadingNode(HEADING_TAGS[kind]))
      return
    case "quote":
      if ($isRangeSelection(selection))
        $setBlocksType(selection, () => $createQuoteNode())
      return
    case "callout":
      $wrapInCallout()
      return
    case "toggle":
      $wrapInToggle()
      return
    case "code":
      if ($isRangeSelection(selection))
        $setBlocksType(selection, () => $createCodeNode())
      return
    case "checklist":
      editor.dispatchCommand(INSERT_CHECK_LIST_COMMAND, undefined)
      return
    case "bullet-list":
      editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined)
      return
    case "numbered-list":
      editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined)
      return
    case "divider":
      editor.dispatchCommand(INSERT_HORIZONTAL_RULE_COMMAND, undefined)
      return
    case "table": {
      // The table goes after the line it was asked for on; an empty line
      // left above it would read as a gap, so the table takes its place.
      const line = $isRangeSelection(selection)
        ? selection.anchor.getNode().getTopLevelElement()
        : null
      editor.dispatchCommand(INSERT_TABLE_COMMAND, {
        columns: "3",
        rows: "3",
        includeHeaders: { rows: true, columns: false }
      })
      if ($isParagraphNode(line) && line.isAttached() && line.isEmpty())
        line.remove()
      return
    }
    case "footnote":
      $insertFootnote()
      return
    case "hint":
      $insertHint(hintText)
  }
}
