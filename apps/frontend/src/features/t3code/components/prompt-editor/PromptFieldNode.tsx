import type { T3CodePromptField } from "@pp/shared"
import { Chip } from "@pp/ui/chip"
import { Tooltip, TooltipContent, TooltipTrigger } from "@pp/ui/tooltip"
import {
  $applyNodeReplacement,
  DecoratorNode,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread
} from "lexical"
import type { ReactNode } from "react"

import {
  promptFieldHint,
  promptFieldLabel
} from "@/features/t3code/lib/promptFields"

type SerializedPromptFieldNode = Spread<
  { field: T3CodePromptField },
  SerializedLexicalNode
>

/**
 * A template field as a chip. Its text is the `{{field}}` placeholder, so the
 * editor's plain text is exactly the stored template.
 */
export class PromptFieldNode extends DecoratorNode<ReactNode> {
  __field: T3CodePromptField

  static getType() {
    return "t3code-prompt-field"
  }

  static clone(node: PromptFieldNode) {
    return new PromptFieldNode(node.__field, node.__key)
  }

  static importJSON(json: SerializedPromptFieldNode) {
    return $createPromptFieldNode(json.field)
  }

  constructor(field: T3CodePromptField, key?: NodeKey) {
    super(key)
    this.__field = field
  }

  exportJSON() {
    return {
      ...super.exportJSON(),
      field: this.__field
    } satisfies SerializedPromptFieldNode
  }

  // Inline like the editor's mention chips, centred on the text by
  // `inline-chip` on the wrapper: an inline-block wrapper the chip's height
  // would stretch the caret beside it.
  createDOM() {
    const span = document.createElement("span")
    span.className = "inline-chip"
    span.style.display = "inline"
    return span
  }

  updateDOM() {
    return false
  }

  isInline() {
    return true
  }

  // The arrows step over a field like one character, as over a mention,
  // instead of selecting it and hiding the caret.
  isKeyboardSelectable() {
    return false
  }

  getTextContent() {
    return `{{${this.__field}}}`
  }

  // Hovering a chip says what it fills in, the line the slash menu shows
  // when inserting it.
  decorate() {
    return (
      <Tooltip>
        <TooltipTrigger render={<Chip kind="label" className="mx-0.5" />}>
          {promptFieldLabel(this.__field)}
        </TooltipTrigger>
        <TooltipContent className="max-w-64">
          {promptFieldHint(this.__field)}
        </TooltipContent>
      </Tooltip>
    )
  }
}

export const $createPromptFieldNode = (field: T3CodePromptField) =>
  $applyNodeReplacement(new PromptFieldNode(field))

export const $isPromptFieldNode = (
  node: LexicalNode | null | undefined
): node is PromptFieldNode => node instanceof PromptFieldNode
