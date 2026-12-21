import { MdastExtension, type MdastImportHandler } from "@lexical/mdast"
import { QuoteContainerNode } from "@lexical/rich-text"
import * as Schema from "effect/Schema"
import {
  $create,
  $createParagraphNode,
  $getState,
  $setState,
  configExtension,
  createState,
  DecoratorNode,
  defineExtension,
  setDOMUnmanaged,
  type LexicalNode
} from "lexical"
import type { FootnoteDefinition, FootnoteReference } from "mdast"
import {
  gfmFootnoteFromMarkdown,
  gfmFootnoteToMarkdown
} from "mdast-util-gfm-footnote"
import { gfmFootnote } from "micromark-extension-gfm-footnote"

/*
 * GitHub's footnotes: a reference in the text (`[^source]`) and the note it
 * points at (`[^source]: The note.`), wherever it's written. The editor
 * (packages/ui) numbers both by the order of the references, as GitHub
 * does, and links each to the other.
 */

const isLabel = Schema.is(Schema.String)

const labelState = createState("label", {
  parse: (value) => (isLabel(value) ? value : "")
})

// The label's identity, as GitHub matches a reference to its note.
export const footnoteId = (label: string) => label.trim().toLowerCase()

export class FootnoteRefNode extends DecoratorNode<null> {
  $config() {
    return this.config("footnote-ref", {
      extends: DecoratorNode,
      stateConfigs: [{ flat: true, stateConfig: labelState }]
    })
  }

  getLabel() {
    const label: string = $getState(this, labelState)
    return label
  }

  createDOM() {
    const element = document.createElement("sup")
    element.dataset.footnoteRef = footnoteId(this.getLabel())
    element.textContent = this.getLabel()
    setDOMUnmanaged(element)
    return element
  }

  updateDOM(previous: this) {
    return previous.getLabel() !== this.getLabel()
  }

  isInline() {
    return true
  }

  getTextContent() {
    return `[^${this.getLabel()}]`
  }

  decorate() {
    return null
  }
}

export const $createFootnoteRefNode = (label: string) =>
  $setState($create(FootnoteRefNode), labelState, label)

export const $isFootnoteRefNode = (
  node: LexicalNode | null | undefined
): node is FootnoteRefNode => node instanceof FootnoteRefNode

export class FootnoteNode extends QuoteContainerNode {
  $config() {
    return this.config("footnote", {
      extends: QuoteContainerNode,
      stateConfigs: [{ flat: true, stateConfig: labelState }]
    })
  }

  getLabel() {
    const label: string = $getState(this, labelState)
    return label
  }

  // The number goes in the marker element (packages/ui); the note follows.
  createDOM() {
    const element = document.createElement("div")
    element.className = "footnote"
    element.dataset.footnote = footnoteId(this.getLabel())
    const marker = document.createElement("span")
    marker.dataset.footnoteMarker = ""
    marker.contentEditable = "false"
    marker.textContent = this.getLabel()
    setDOMUnmanaged(marker)
    element.append(marker)
    return element
  }

  getDOMSlot(element: HTMLElement) {
    return super
      .getDOMSlot(element)
      .withAfter(element.querySelector("[data-footnote-marker]"))
  }

  updateDOM(previous: this) {
    return previous.getLabel() !== this.getLabel()
  }
}

export const $createFootnoteNode = (label: string) =>
  $setState($create(FootnoteNode), labelState, label)

export const $isFootnoteNode = (
  node: LexicalNode | null | undefined
): node is FootnoteNode => node instanceof FootnoteNode

const labelOf = (node: FootnoteReference | FootnoteDefinition) =>
  node.label ?? node.identifier

const $importRef: MdastImportHandler<FootnoteReference> = (node) =>
  $createFootnoteRefNode(labelOf(node))

const $importFootnote: MdastImportHandler<FootnoteDefinition> = (
  node,
  context
) => {
  const blocks = context.importChildren(node)
  return $createFootnoteNode(labelOf(node)).append(
    ...(blocks.length === 0 ? [$createParagraphNode()] : blocks)
  )
}

export const FootnoteExtension = defineExtension({
  name: "@pp/footnote",
  nodes: [FootnoteRefNode, FootnoteNode],
  dependencies: [
    configExtension(MdastExtension, {
      micromarkExtensions: [gfmFootnote()],
      mdastExtensions: [gfmFootnoteFromMarkdown()],
      toMarkdownExtensions: [gfmFootnoteToMarkdown()],
      importRules: [
        { type: "footnoteReference", $import: $importRef },
        { type: "footnoteDefinition", $import: $importFootnote }
      ],
      exportRules: [
        {
          type: FootnoteRefNode,
          $export: (node) =>
            $isFootnoteRefNode(node)
              ? {
                  type: "footnoteReference",
                  identifier: footnoteId(node.getLabel()),
                  label: node.getLabel()
                }
              : null
        },
        {
          type: FootnoteNode,
          $export: (node, context) =>
            $isFootnoteNode(node)
              ? {
                  type: "footnoteDefinition",
                  identifier: footnoteId(node.getLabel()),
                  label: node.getLabel(),
                  children: context.exportBlocks(node)
                }
              : null
        }
      ]
    })
  ]
})
