import {
  $applyNodeReplacement,
  DecoratorNode,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread
} from "lexical"

import { nodeViews } from "../node-views"

export interface PaperPayload {
  readonly url: string
  readonly label: string
}

export type SerializedPaperNode = Spread<
  {
    url: string
    label: string
  },
  SerializedLexicalNode
>

export class PaperNode extends DecoratorNode<unknown> {
  __url: string
  __label: string

  static getType() {
    return "paper"
  }

  static clone(node: PaperNode) {
    return new PaperNode({ url: node.__url, label: node.__label }, node.__key)
  }

  constructor(payload: PaperPayload, key?: NodeKey) {
    super(key)
    this.__url = payload.url
    this.__label = payload.label
  }

  createDOM() {
    const span = document.createElement("span")
    span.setAttribute("data-paper-design", "true")
    span.style.display = "inline-block"
    span.style.verticalAlign = "middle"
    span.style.maxWidth = "100%"
    return span
  }

  updateDOM() {
    return false
  }

  isInline() {
    return true
  }

  getTextContent() {
    return this.__url
  }

  getUrl() {
    return this.getLatest().__url
  }

  getLabel() {
    return this.getLatest().__label
  }

  setLabel(label: string) {
    this.getWritable().__label = label
  }

  exportJSON() {
    return {
      ...super.exportJSON(),
      type: "paper",
      version: 1,
      url: this.__url,
      label: this.__label
    }
  }

  static importJSON(serialized: SerializedPaperNode) {
    return $createPaperNode({
      url: serialized.url,
      label: serialized.label
    })
  }

  decorate(editor: LexicalEditor) {
    return nodeViews(editor).paper?.(this) ?? null
  }
}

export function $createPaperNode(payload: PaperPayload) {
  return $applyNodeReplacement(new PaperNode(payload))
}

export function $isPaperNode(
  node: LexicalNode | null | undefined
): node is PaperNode {
  return node instanceof PaperNode
}
