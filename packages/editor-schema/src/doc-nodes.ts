import { CodeExtension } from "@lexical/code-core"
import { HorizontalRuleExtension } from "@lexical/extension"
import { AutoLinkNode, LinkExtension } from "@lexical/link"
import { CheckListExtension, ListExtension } from "@lexical/list"
import { RichTextExtension } from "@lexical/rich-text"
import { TableExtension } from "@lexical/table"
import { configExtension, defineExtension } from "lexical"

import { AttachmentExtension } from "./attachments/attachment-extension"
import { SyncedBlockExtension } from "./blocks/synced-block-node"
import { TicketBlockExtension } from "./blocks/ticket-block-extension"
import { TicketBlockMarkdownExtension } from "./blocks/ticket-block-markdown"
import { CalloutExtension } from "./callout-node"
import { ChecklistItemNode } from "./checklist-item-node"
import { DetailsExtension } from "./details-node"
import { FigmaExtension } from "./figma/figma-extension"
import { FootnoteExtension } from "./footnote-node"
import { KbdExtension } from "./kbd-node"
import { MarkdownExtension } from "./markdown-extension"
import { MentionExtension } from "./mentions/mention-extension"
import { PaperExtension } from "./paper/paper-extension"
import { TicketListExtension } from "./ticket-list-node"

// Bump it when a node class here or its stored fields change.
export const DOC_SCHEMA_VERSION = 5

export const EditorNodesExtension = defineExtension({
  name: "@pp/editor-nodes",
  nodes: [AutoLinkNode, ChecklistItemNode],
  dependencies: [
    MarkdownExtension,
    CalloutExtension,
    DetailsExtension,
    KbdExtension,
    FootnoteExtension,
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
    TicketListExtension,
    TicketBlockExtension,
    SyncedBlockExtension
  ]
})

export const DocNodesExtension = defineExtension({
  name: "@pp/doc-nodes",
  dependencies: [
    EditorNodesExtension,
    TicketBlockMarkdownExtension,
    AttachmentExtension
  ]
})
