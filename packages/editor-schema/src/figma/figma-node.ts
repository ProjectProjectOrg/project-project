import {
  parseFigmaUrl,
  type FigmaDensity,
  type FigmaRef,
  type TicketId
} from "@pp/shared"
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

// Where a ticket's attachments and Figma links live.
export type TicketTarget = Readonly<{
  orgSlug: string
  slug: string
  ticketId: TicketId
}>

export interface FigmaPayload {
  readonly url: string
  readonly label: string
  readonly ref: FigmaRef | null
  readonly density?: FigmaDensity
  readonly request?: TicketTarget | null
}

export type SerializedFigmaNode = Spread<
  {
    url: string
    label: string
    density: FigmaDensity
  },
  SerializedLexicalNode
>

export class FigmaNode extends DecoratorNode<unknown> {
  __url: string
  __label: string
  __ref: FigmaRef | null
  __density: FigmaDensity
  __request: TicketTarget | null

  static getType() {
    return "figma"
  }

  static clone(node: FigmaNode) {
    return new FigmaNode(
      {
        url: node.__url,
        label: node.__label,
        ref: node.__ref,
        density: node.__density,
        request: node.__request
      },
      node.__key
    )
  }

  constructor(payload: FigmaPayload, key?: NodeKey) {
    super(key)
    this.__url = payload.url
    this.__label = payload.label
    this.__ref = payload.ref
    this.__density = payload.density ?? "rich"
    this.__request = payload.request ?? null
  }

  createDOM() {
    const span = document.createElement("span")
    span.setAttribute("data-figma-kind", this.__ref?.kind ?? "unknown")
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

  getRef() {
    return this.getLatest().__ref
  }

  getDensity() {
    return this.getLatest().__density
  }

  setDensity(density: FigmaDensity) {
    const writable = this.getWritable()
    writable.__density = density
  }

  setRequest(request: TicketTarget | null) {
    const writable = this.getWritable()
    writable.__request = request
  }

  exportJSON() {
    return {
      ...super.exportJSON(),
      type: "figma",
      version: 1,
      url: this.__url,
      label: this.__label,
      density: this.__density
    }
  }

  static importJSON(serialized: SerializedFigmaNode) {
    return $createFigmaNode({
      url: serialized.url,
      label: serialized.label,
      ref: parseFigmaUrl(serialized.url),
      density: serialized.density ?? "rich"
    })
  }

  decorate(editor: LexicalEditor) {
    return nodeViews(editor).figma?.(this) ?? null
  }
}

export function $createFigmaNode(payload: FigmaPayload) {
  return $applyNodeReplacement(new FigmaNode(payload))
}

export function $isFigmaNode(
  node: LexicalNode | null | undefined
): node is FigmaNode {
  return node instanceof FigmaNode
}
