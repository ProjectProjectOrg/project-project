import type { AttachmentDensity } from "@pp/shared"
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

export type AttachmentKind = "image" | "file"

export interface AttachmentPayload {
  readonly url: string
  readonly alt: string
  readonly filename: string
  readonly kind: AttachmentKind
  readonly uploadId?: string
  readonly progress?: number
  readonly width?: number | null
  readonly failed?: boolean
  readonly density?: AttachmentDensity
}

export type SerializedAttachmentNode = Spread<
  {
    url: string
    alt: string
    filename: string
    kind: AttachmentKind
    width: number | null
    density: AttachmentDensity
  },
  SerializedLexicalNode
>

export class AttachmentNode extends DecoratorNode<unknown> {
  __url: string
  __alt: string
  __filename: string
  __kind: AttachmentKind
  __uploadId: string | undefined
  __progress: number
  __width: number | null
  __failed: boolean
  __density: AttachmentDensity

  static getType() {
    return "attachment"
  }

  static clone(node: AttachmentNode) {
    return new AttachmentNode(
      {
        url: node.__url,
        alt: node.__alt,
        filename: node.__filename,
        kind: node.__kind,
        uploadId: node.__uploadId,
        progress: node.__progress,
        width: node.__width,
        failed: node.__failed,
        density: node.__density
      },
      node.__key
    )
  }

  constructor(payload: AttachmentPayload, key?: NodeKey) {
    super(key)
    this.__url = payload.url
    this.__alt = payload.alt
    this.__filename = payload.filename
    this.__kind = payload.kind
    this.__uploadId = payload.uploadId
    this.__progress = payload.progress ?? 0
    this.__width = payload.width ?? null
    this.__failed = payload.failed ?? false
    this.__density = payload.density ?? "rich"
  }

  createDOM() {
    const span = document.createElement("span")
    span.setAttribute("data-attachment-kind", this.__kind)
    span.style.display = this.__kind === "image" ? "block" : "inline-block"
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
    return this.__filename
  }

  getUrl() {
    return this.getLatest().__url
  }

  getAlt() {
    return this.getLatest().__alt
  }

  getFilename() {
    return this.getLatest().__filename
  }

  getKind() {
    return this.getLatest().__kind
  }

  getUploadId() {
    return this.getLatest().__uploadId
  }

  getProgress() {
    return this.getLatest().__progress
  }

  getFailed() {
    return this.getLatest().__failed
  }

  getWidth() {
    return this.getLatest().__width
  }

  setWidth(width: number | null) {
    const writable = this.getWritable()
    writable.__width = width
  }

  getDensity() {
    return this.getLatest().__density
  }

  setDensity(density: AttachmentDensity) {
    const writable = this.getWritable()
    writable.__density = density
  }

  setProgress(fraction: number) {
    const writable = this.getWritable()
    writable.__progress = fraction
  }

  setFailed(failed: boolean) {
    const writable = this.getWritable()
    writable.__failed = failed
  }

  setCommitted(url: string) {
    const writable = this.getWritable()
    writable.__url = url
    writable.__uploadId = undefined
    writable.__failed = false
    writable.__progress = 1
  }

  exportJSON() {
    return {
      ...super.exportJSON(),
      type: "attachment",
      version: 1,
      url: this.__url,
      alt: this.__alt,
      filename: this.__filename,
      kind: this.__kind,
      width: this.__width,
      density: this.__density
    }
  }

  static importJSON(serialized: SerializedAttachmentNode) {
    return $createAttachmentNode({
      url: serialized.url,
      alt: serialized.alt,
      filename: serialized.filename,
      kind: serialized.kind,
      width: serialized.width ?? null,
      density: serialized.density ?? "rich"
    })
  }

  decorate(editor: LexicalEditor) {
    return nodeViews(editor).attachment?.(this) ?? null
  }
}

export function $createAttachmentNode(payload: AttachmentPayload) {
  return $applyNodeReplacement(new AttachmentNode(payload))
}

export function $isAttachmentNode(
  node: LexicalNode | null | undefined
): node is AttachmentNode {
  return node instanceof AttachmentNode
}
