import { CodeExtension } from "@lexical/code-core"
import { HorizontalRuleExtension } from "@lexical/extension"
import { LinkExtension } from "@lexical/link"
import { CheckListExtension, ListExtension } from "@lexical/list"
import { RichTextExtension } from "@lexical/rich-text"
import { TableExtension } from "@lexical/table"
import { configExtension, defineExtension } from "lexical"

import { AttachmentExtension } from "./attachments/attachment-extension"
import { SyncedBlockExtension } from "./blocks/synced-block-node"
import { TicketBlockExtension } from "./blocks/ticket-block-extension"
import { TicketBlockMarkdownExtension } from "./blocks/ticket-block-markdown"
import { ChecklistItemNode } from "./checklist-item-node"
import { FigmaExtension } from "./figma/figma-extension"
import { MarkdownExtension } from "./markdown-extension"
import { MentionExtension } from "./mentions/mention-extension"
import { PaperExtension } from "./paper/paper-extension"

// Bump it when a node class here or its stored fields change.
export const DOC_SCHEMA_VERSION = 1

export const DocNodesExtension = defineExtension({
  name: "@pp/doc-nodes",
  namespace: "ProjectDoc",
  onError: (error) => {
    throw error
  },
  // The browser's list items are its own checklist node (it draws the
  // checkbox), so a doc written there holds them: the server has to know
  // the type to read the doc and save it.
  nodes: [ChecklistItemNode],
  dependencies: [
    MarkdownExtension,
    RichTextExtension,
    configExtension(TableExtension, {
      hasCellMerge: false,
      hasCellBackgroundColor: false,
      hasHorizontalScroll: true
    }),
    ListExtension,
    CheckListExtension,
    LinkExtension,
    CodeExtension,
    HorizontalRuleExtension,
    MentionExtension,
    FigmaExtension,
    PaperExtension,
    TicketBlockExtension,
    SyncedBlockExtension,
    TicketBlockMarkdownExtension,
    AttachmentExtension
  ]
})
