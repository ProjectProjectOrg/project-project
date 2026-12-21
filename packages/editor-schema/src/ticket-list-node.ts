import { MdastExtension, type MdastImportHandler } from "@lexical/mdast"
import {
  $applyNodeReplacement,
  configExtension,
  DecoratorNode,
  defineExtension,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread
} from "lexical"
import type { Link } from "mdast"

import { plainText } from "./markdown-extension"
import { nodeViews } from "./node-views"

/*
 * A link to a project's backlog, written as the bare URL. Alone on its line
 * it shows the backlog's tickets, live, filtered as the link's query says
 * (?status=in-progress&tags=docs); in a sentence it's the link. The file
 * keeps the URL, so on GitHub it's a link to the same list.
 */

const BACKLOG_PATH = /^\/orgs\/([^/]+)\/projects\/([^/]+)\/backlog\/?$/u

// The project a backlog link lists and its filters, or null for any other
// URL. Which app it points at is for the app to judge: the file doesn't
// know where it's served.
export function ticketListTarget(url: string) {
  if (!URL.canParse(url)) return null
  const parsed = new URL(url)
  // Slugs are URL-safe, so the path is matched as it is.
  const [, orgSlug, slug] = BACKLOG_PATH.exec(parsed.pathname) ?? []
  if (orgSlug === undefined || slug === undefined) return null
  return { origin: parsed.origin, orgSlug, slug, search: parsed.search }
}

// How the link was written: bare, in <>, or as [url](url). It's saved the
// same way, so a doc's file only changes where its words do.
type LinkStyle = NonNullable<NonNullable<Link["data"]>["mdastLinkStyle"]>

export type SerializedTicketListNode = Spread<
  { url: string; style: LinkStyle },
  SerializedLexicalNode
>

export class TicketListNode extends DecoratorNode<unknown> {
  __url: string
  __style: LinkStyle

  static getType() {
    return "ticket-list"
  }

  static clone(node: TicketListNode) {
    return new TicketListNode(node.__url, node.__style, node.__key)
  }

  constructor(url: string, style: LinkStyle, key?: NodeKey) {
    super(key)
    this.__url = url
    this.__style = style
  }

  createDOM() {
    const span = document.createElement("span")
    span.setAttribute("data-ticket-list", "")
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
    return this.getLatest().__url
  }

  getUrl() {
    return this.getLatest().__url
  }

  setUrl(url: string) {
    this.getWritable().__url = url
  }

  getStyle() {
    return this.getLatest().__style
  }

  exportJSON() {
    return {
      ...super.exportJSON(),
      type: "ticket-list",
      version: 1,
      url: this.__url,
      style: this.__style
    } satisfies SerializedTicketListNode
  }

  static importJSON(serialized: SerializedTicketListNode) {
    return $createTicketListNode(serialized.url, serialized.style)
  }

  decorate(editor: LexicalEditor) {
    return nodeViews(editor).ticketList?.(this) ?? null
  }
}

export function $createTicketListNode(
  url: string,
  style: LinkStyle = "literal"
) {
  return $applyNodeReplacement(new TicketListNode(url, style))
}

export function $isTicketListNode(
  node: LexicalNode | null | undefined
): node is TicketListNode {
  return node instanceof TicketListNode
}

// The style a link's first character gives it; any other is bare.
const OPENED_BY: ReadonlyMap<string, LinkStyle> = new Map([
  ["[", "inline"],
  ["<", "autolink"]
])

// Only a bare URL: a link with its own words ("[open work](…)") stays a
// link, so its words aren't lost.
const $importTicketList: MdastImportHandler<Link> = (node, context) => {
  if (plainText(node) !== node.url || ticketListTarget(node.url) === null)
    return context.next()
  const first = context.source[node.position?.start.offset ?? -1] ?? ""
  return $createTicketListNode(node.url, OPENED_BY.get(first) ?? "literal")
}

export const TicketListExtension = defineExtension({
  name: "@pp/ticket-list",
  nodes: [TicketListNode],
  dependencies: [
    configExtension(MdastExtension, {
      importRules: [{ type: "link", $import: $importTicketList }],
      exportRules: [
        {
          type: TicketListNode,
          $export: (node) =>
            $isTicketListNode(node)
              ? {
                  type: "link",
                  url: node.getUrl(),
                  data: { mdastLinkStyle: node.getStyle() },
                  children: [{ type: "text", value: node.getUrl() }]
                }
              : null
        }
      ]
    })
  ]
})
