import {
  MdastExtension,
  type MdastConfig,
  type MdastImportHandler
} from "@lexical/mdast"
import { QuoteContainerNode } from "@lexical/rich-text"
import {
  $create,
  $createParagraphNode,
  $createTextNode,
  $isParagraphNode,
  configExtension,
  defineExtension,
  setDOMUnmanaged,
  type LexicalNode
} from "lexical"
import type { Parent, Root, RootContent } from "mdast"
import type { Construct, State } from "micromark-util-types"

/*
 * A toggle: a line that, clicked, shows the blocks under it. Stored as
 * GitHub's
 *
 *   <details>
 *   <summary>Full log</summary>
 *
 *   …blocks…
 *
 *   </details>
 *
 * Its first paragraph is the summary. Read a line at a time, as callouts
 * are, so hand-written ones parse without blank lines around the tags.
 */

export class DetailsNode extends QuoteContainerNode {
  $config() {
    return this.config("details", { extends: QuoteContainerNode })
  }

  // The toggle button is wired up by the editor (packages/ui); whether a
  // toggle is open is this screen's, not the doc's.
  createDOM() {
    const element = document.createElement("div")
    element.className = "details"
    const toggle = document.createElement("span")
    toggle.dataset.detailsToggle = ""
    toggle.contentEditable = "false"
    setDOMUnmanaged(toggle)
    element.append(toggle)
    return element
  }

  getDOMSlot(element: HTMLElement) {
    return super
      .getDOMSlot(element)
      .withAfter(element.querySelector("[data-details-toggle]"))
  }

  updateDOM() {
    return false
  }
}

export const $createDetailsNode = (summary = "") =>
  $create(DetailsNode).append(
    $createParagraphNode().append(
      ...(summary === "" ? [] : [$createTextNode(summary)])
    )
  )

export const $isDetailsNode = (
  node: LexicalNode | null | undefined
): node is DetailsNode => node instanceof DetailsNode

const SUMMARY = String.raw`<summary>(.*?)<\/summary>`
const DETAILS_OPEN = new RegExp(
  String.raw`^ {0,3}<details(?:\s+open)?\s*>(?:\s*${SUMMARY})?\s*$`
)
const DETAILS_SUMMARY = new RegExp(String.raw`^ {0,3}${SUMMARY}\s*$`)
const DETAILS_CLOSE = /^ {0,3}<\/details>\s*$/

type DetailsLine = Readonly<{
  type: "detailsLine"
  value: string
  position?: Parent["position"]
}>

type DetailsSummary = Readonly<{
  type: "detailsSummary"
  children: [{ type: "text"; value: string }]
  position?: Parent["position"]
  data: Parent["data"]
}>

// The summary leads the children, so react-markdown draws it in place.
type Details = {
  type: "details"
  children: [DetailsSummary, ...Array<RootContent>]
  position?: Parent["position"]
  data?: Parent["data"]
}

declare module "mdast" {
  interface RootContentMap {
    details: Details
    detailsLine: DetailsLine
    detailsSummary: DetailsSummary
  }
}

declare module "micromark-util-types" {
  interface TokenTypeMap {
    detailsLine: "detailsLine"
  }
}

const isDetailsLine = (line: string) =>
  DETAILS_OPEN.test(line) ||
  DETAILS_SUMMARY.test(line) ||
  DETAILS_CLOSE.test(line)

const detailsLine: Construct = {
  name: "detailsLine",
  add: "before",
  tokenize(effects, ok, nok) {
    let line = ""
    const inside: State = (code) => {
      if (code === null || code < -2) {
        if (!isDetailsLine(line)) return nok(code)
        effects.exit("detailsLine")
        return ok(code)
      }
      line += code < 0 ? " " : String.fromCodePoint(code)
      effects.consume(code)
      return inside
    }
    return (code) => {
      effects.enter("detailsLine")
      return inside(code)
    }
  }
}

// The index of the line that closes the toggle opened at `start`, past any
// toggles inside it, or -1.
const closingLine = (nodes: ReadonlyArray<RootContent>, start: number) => {
  let depth = 0
  for (let index = start; index < nodes.length; index++) {
    const node = nodes[index]
    if (node.type !== "detailsLine") continue
    if (DETAILS_OPEN.test(node.value)) depth++
    else if (DETAILS_CLOSE.test(node.value)) depth--
    if (depth === 0) return index
  }
  return -1
}

const unescapeHtml = (text: string) =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")

const summaryOf = (text: string) =>
  ({
    type: "detailsSummary",
    children: [{ type: "text", value: unescapeHtml(text) }],
    data: { hName: "summary" }
  }) satisfies DetailsSummary

// Pairs the toggle lines among `nodes` into toggles, in callouts and ticket
// blocks too.
const grouped = (nodes: ReadonlyArray<RootContent>) => {
  const children: Array<RootContent> = []
  for (let index = 0; index < nodes.length; index++) {
    const at = nodes[index]
    const node =
      at.type === "ticketBlock" || at.type === "callout"
        ? { ...at, children: grouped(at.children) }
        : at
    const open =
      node.type === "detailsLine" ? DETAILS_OPEN.exec(node.value) : null
    const end = open === null ? -1 : closingLine(nodes, index)
    const close = nodes[end]
    if (open === null || close === undefined) {
      children.push(node)
      continue
    }
    const body = nodes.slice(index + 1, end)
    const first = body[0]
    const summary =
      open[1] ??
      (first?.type === "detailsLine"
        ? DETAILS_SUMMARY.exec(first.value)?.[1]
        : undefined)
    children.push({
      type: "details",
      children: [
        summaryOf(summary ?? ""),
        ...grouped(
          open[1] === undefined && summary !== undefined ? body.slice(1) : body
        )
      ],
      position:
        node.position && close.position
          ? { start: node.position.start, end: close.position.end }
          : undefined,
      data: { hName: "details" }
    })
    index = end
  }
  return children
}

// The syntax, for the editor and for react-markdown (packages/ui).
export const detailsSyntax = {
  micromark: {
    flow: { 60: detailsLine }
  } satisfies MdastConfig["micromarkExtensions"][number],
  mdast: {
    enter: {
      detailsLine(token) {
        this.enter(
          { type: "detailsLine", value: this.sliceSerialize(token) },
          token
        )
      }
    },
    exit: {
      detailsLine(token) {
        this.exit(token)
      }
    },
    transforms: [
      (tree: Root) => {
        tree.children = grouped(tree.children)
      }
    ]
  } satisfies MdastConfig["mdastExtensions"][number]
}

const $importDetails: MdastImportHandler<Details> = (node, context) => {
  const [summary, ...body] = node.children
  return $createDetailsNode(summary.children[0].value).append(
    ...body.flatMap((child) => context.importNode(child))
  )
}

// A toggle line left unpaired is text.
const $importDetailsLine: MdastImportHandler<DetailsLine> = (node) =>
  $createParagraphNode().append($createTextNode(node.value))

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

export const DetailsExtension = defineExtension({
  name: "@pp/details",
  nodes: [DetailsNode],
  dependencies: [
    configExtension(MdastExtension, {
      micromarkExtensions: [detailsSyntax.micromark],
      mdastExtensions: [detailsSyntax.mdast],
      importRules: [
        { type: "details", $import: $importDetails },
        { type: "detailsLine", $import: $importDetailsLine }
      ],
      exportRules: [
        {
          type: DetailsNode,
          $export: (node, context) => {
            if (!$isDetailsNode(node)) return null
            const [first, ...rest] = node.getChildren()
            const titled = $isParagraphNode(first)
            const summary = titled
              ? first.getTextContent().replace(/\s+/g, " ").trim()
              : ""
            return [
              {
                type: "html",
                value:
                  summary === ""
                    ? "<details>"
                    : `<details>\n<summary>${escapeHtml(summary)}</summary>`
              },
              ...context.exportBlocks(titled ? rest : node.getChildren()),
              { type: "html", value: "</details>" }
            ]
          }
        }
      ]
    })
  ]
})
