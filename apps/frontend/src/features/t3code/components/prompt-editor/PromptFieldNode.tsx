import type { T3CodePromptField, T3CodePromptValues } from "@pp/shared"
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
import { createContext, type ReactNode, use } from "react"

import {
  promptFieldHint,
  promptFieldLabel
} from "@/features/t3code/lib/promptFields"

/** The values a ticket fills in, when the editor is for one ticket. */
export const PromptFieldValues = createContext<T3CodePromptValues | null>(null)

// A description can be long; the tooltip shows its start.
const VALUE_PREVIEW = 240

const preview = (value: string) =>
  value.length > VALUE_PREVIEW
    ? `${value.slice(0, VALUE_PREVIEW).trimEnd()}…`
    : value

/**
 * Hovering a chip says what it fills in: this ticket's value when there is
 * one, otherwise the line the slash menu shows when inserting it.
 */
function PromptFieldChip({ field }: Readonly<{ field: T3CodePromptField }>) {
  const value = use(PromptFieldValues)?.[field] ?? ""
  return (
    <Tooltip>
      <TooltipTrigger render={<Chip kind="label" className="mx-0.5" />}>
        {promptFieldLabel(field)}
      </TooltipTrigger>
      <TooltipContent className="max-w-64">
        {value.trim() === "" ? promptFieldHint(field) : preview(value)}
      </TooltipContent>
    </Tooltip>
  )
}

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

  decorate() {
    return <PromptFieldChip field={this.__field} />
  }
}

export const $createPromptFieldNode = (field: T3CodePromptField) =>
  $applyNodeReplacement(new PromptFieldNode(field))

export const $isPromptFieldNode = (
  node: LexicalNode | null | undefined
): node is PromptFieldNode => node instanceof PromptFieldNode
