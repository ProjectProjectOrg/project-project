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

export const PromptFieldValues = createContext<T3CodePromptValues | null>(null)

const VALUE_PREVIEW = 240

const preview = (value: string) =>
  value.length > VALUE_PREVIEW
    ? `${value.slice(0, VALUE_PREVIEW).trimEnd()}…`
    : value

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

  createDOM() {
    const span = document.createElement("span")
    span.className = "inline-chip"
    // An inline-block wrapper would stretch the caret beside the chip.
    span.style.display = "inline"
    return span
  }

  updateDOM() {
    return false
  }

  isInline() {
    return true
  }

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
