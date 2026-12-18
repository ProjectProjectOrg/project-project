import { $createSyncedBlockNode } from "@pp/editor-schema/blocks/synced-block-node"
import type { TicketBlockNode } from "@pp/editor-schema/blocks/ticket-block-node"

export function $revertToReference(node: TicketBlockNode) {
  const reference = $createSyncedBlockNode(node.getBlockType(), "", "reference")
  node.replace(reference)
  reference.selectNext()
  return reference
}
