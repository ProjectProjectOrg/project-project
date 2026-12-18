import {
  $applyNodeReplacement,
  $isRootNode,
  DecoratorNode,
  createCommand,
  defineExtension,
  type LexicalCommand,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread
} from "lexical"

import { nodeViews } from "../node-views"

export type SyncedBlockMode = "synced" | "reference"

export type DetachSyncedBlockPayload = Readonly<{
  key: NodeKey
  content: string
}>

export const DETACH_SYNCED_BLOCK_COMMAND: LexicalCommand<DetachSyncedBlockPayload> =
  createCommand("DETACH_SYNCED_BLOCK_COMMAND")

export type SerializedSyncedBlockNode = Spread<
  { blockType: string; snapshot: string; mode: SyncedBlockMode },
  SerializedLexicalNode
>

export class SyncedBlockNode extends DecoratorNode<unknown> {
  __blockType: string
  __snapshot: string
  __mode: SyncedBlockMode

  static getType() {
    return "synced-block"
  }

  static clone(node: SyncedBlockNode) {
    return new SyncedBlockNode(
      node.__blockType,
      node.__snapshot,
      node.__mode,
      node.__key
    )
  }

  static importJSON(serialized: SerializedSyncedBlockNode) {
    return $createSyncedBlockNode(
      serialized.blockType,
      serialized.snapshot,
      serialized.mode
    ).updateFromJSON(serialized)
  }

  constructor(
    blockType: string,
    snapshot: string,
    mode: SyncedBlockMode = "synced",
    key?: NodeKey
  ) {
    super(key)
    this.__blockType = blockType
    this.__snapshot = snapshot
    this.__mode = mode
  }

  exportJSON() {
    return {
      ...super.exportJSON(),
      blockType: this.__blockType,
      snapshot: this.__snapshot,
      mode: this.__mode
    }
  }

  getBlockType() {
    return this.getLatest().__blockType
  }

  getSnapshot() {
    return this.getLatest().__snapshot
  }

  getMode() {
    return this.getLatest().__mode
  }

  setSnapshot(snapshot: string) {
    const writable = this.getWritable()
    writable.__snapshot = snapshot
    return writable
  }

  getTextContent() {
    return this.getLatest().__snapshot
  }

  createDOM() {
    const element = document.createElement("div")
    element.className = "ticket-block group/reveal whitespace-normal"
    element.dataset.blockType = this.__blockType
    element.dataset.sync = ""
    return element
  }

  updateDOM() {
    return false
  }

  isInline() {
    return false
  }

  decorate(editor: LexicalEditor) {
    return nodeViews(editor).syncedBlock?.(this) ?? null
  }
}

export function $createSyncedBlockNode(
  blockType: string,
  snapshot: string,
  mode: SyncedBlockMode = "synced"
) {
  return $applyNodeReplacement(new SyncedBlockNode(blockType, snapshot, mode))
}

export function $isSyncedBlockNode(
  node: LexicalNode | null | undefined
): node is SyncedBlockNode {
  return node instanceof SyncedBlockNode
}

export function $liftNestedSyncedBlock(node: SyncedBlockNode) {
  const outermost = node.getParents().findLast((parent) => !$isRootNode(parent))
  if (outermost !== undefined) outermost.insertAfter(node)
}

export const SyncedBlockExtension = defineExtension({
  name: "@pp/synced-block",
  nodes: [SyncedBlockNode],
  register: (editor) =>
    editor.registerNodeTransform(SyncedBlockNode, $liftNestedSyncedBlock)
})
