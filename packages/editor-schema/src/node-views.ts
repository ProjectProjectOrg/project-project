import { getPeerDependencyFromEditor } from "@lexical/extension"
import { defineExtension, safeCast, type LexicalEditor } from "lexical"

import type { AttachmentNode } from "./attachments/attachment-node"
import type { SyncedBlockNode } from "./blocks/synced-block-node"
import type { FigmaNode } from "./figma/figma-node"
import type { ImageNode } from "./image-node"
import type { MentionNode } from "./mentions/mention-node"
import type { PaperNode } from "./paper/paper-node"
import type { TicketListNode } from "./ticket-list-node"

export const NodeViewsExtension = defineExtension({
  name: "@pp/node-views",
  config: safeCast<
    Partial<
      Readonly<{
        attachment: (node: AttachmentNode) => unknown
        figma: (node: FigmaNode) => unknown
        image: (node: ImageNode) => unknown
        mention: (node: MentionNode) => unknown
        paper: (node: PaperNode) => unknown
        syncedBlock: (node: SyncedBlockNode) => unknown
        ticketList: (node: TicketListNode) => unknown
      }>
    >
  >({})
})

export const nodeViews = (editor: LexicalEditor) =>
  getPeerDependencyFromEditor<typeof NodeViewsExtension>(
    editor,
    NodeViewsExtension.name
  )?.config ?? {}
