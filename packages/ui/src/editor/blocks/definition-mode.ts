import { mergeRegister } from "@lexical/utils"
import { SyncedBlockNode } from "@pp/editor-schema/blocks/synced-block-node"
import { TicketBlockNode } from "@pp/editor-schema/blocks/ticket-block-node"
import { defineExtension, TextNode, type LexicalEditor } from "lexical"

import { $convertTrailingHint, HintNode } from "../../editor/hint-node"
import { $unwrapBlock } from "./block-commands"

export const HintExtension = defineExtension({
  name: "@pp/block-hint",
  nodes: [HintNode],
  register: (editor) =>
    editor.registerNodeTransform(TextNode, $convertTrailingHint)
})

export const registerNoNestedBlocks = (editor: LexicalEditor) =>
  mergeRegister(
    editor.registerNodeTransform(TicketBlockNode, (node) => {
      $unwrapBlock(node, "")
    }),
    editor.registerNodeTransform(SyncedBlockNode, (node) => {
      $unwrapBlock(node, node.getSnapshot())
    })
  )
