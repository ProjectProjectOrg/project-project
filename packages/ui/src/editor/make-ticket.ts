import { $isCodeNode } from "@lexical/code-core"
import {
  $createListNode,
  $isListItemNode,
  $isListNode,
  type ListItemNode
} from "@lexical/list"
import { $findMatchingParent } from "@lexical/utils"
import { $createMentionNode } from "@pp/editor-schema/mentions/mention-node"
import type { TicketId } from "@pp/shared"
import {
  $createTextNode,
  $getNodeByKey,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  createCommand,
  type NodeKey
} from "lexical"

// Turns the line under the cursor into a ticket (the doc's "Make ticket").
export const MAKE_TICKET_COMMAND = createCommand<void>("MAKE_TICKET_COMMAND")

const TITLE_LENGTH = 200

// The line a new ticket comes from, and its title: the selected words, or
// the whole line (a list item or a top-level block) when nothing or more
// than one line is selected. Null in code, or on an empty line.
export function $ticketSource() {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return null
  const anchor = selection.anchor.getNode()
  if ([anchor, ...anchor.getParents()].some($isCodeNode)) return null
  const line =
    $findMatchingParent(anchor, $isListItemNode) ?? anchor.getTopLevelElement()
  if (line === null) return null
  const picked = selection.getTextContent()
  const text =
    picked.trim() === "" || picked.includes("\n")
      ? line.getTextContent()
      : picked
  const title = text.replaceAll(/\s+/gu, " ").trim().slice(0, TITLE_LENGTH)
  return title === "" ? null : { key: line.getKey(), title }
}

// A checklist item that became a ticket loses its box: the ticket's status
// is what counts now. It moves into a bullet list of its own between the
// checklist's items before and after it. Its sub-items go with it: a
// nested list is the item right after it, holding only that list.
function $intoBullet(item: ListItemNode) {
  const list = item.getParent()
  if (!$isListNode(list) || list.getListType() !== "check") return
  const following = item.getNextSiblings()
  const ownEnd = following.findIndex(
    (next) => !($isListItemNode(next) && $isListNode(next.getFirstChild()))
  )
  const own = ownEnd === -1 ? following : following.slice(0, ownEnd)
  const after = following.slice(own.length)
  const bullets = $createListNode("bullet")
  list.insertAfter(bullets)
  bullets.append(item, ...own)
  item.setChecked(undefined)
  if (after.length > 0)
    bullets.insertAfter($createListNode("check").append(...after))
  if (list.getChildrenSize() === 0) list.remove()
}

// Ends the line with the new ticket's chip, keeping its words. Does nothing
// when the line was deleted while the ticket was being made.
export function $attachTicket(key: NodeKey, ticketId: TicketId) {
  const line = $getNodeByKey(key)
  if (!$isElementNode(line)) return
  const text = line.getTextContent()
  if (text !== "" && !/\s$/u.test(text)) line.append($createTextNode(" "))
  line.append($createMentionNode("ticket", ticketId, ticketId))
  if ($isListItemNode(line)) $intoBullet(line)
}
