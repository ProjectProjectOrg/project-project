import {
  $convertToMarkdownString,
  MdastExtension,
  type MdastConfig,
  type MdastImportHandler
} from "@lexical/mdast"
import { QuoteContainerNode } from "@lexical/rich-text"
import {
  BLOCK_ICONS,
  isWheelHex,
  LibraryColor,
  type BlockIconName
} from "@pp/shared"
import * as Schema from "effect/Schema"
import {
  $create,
  $createParagraphNode,
  $createTextNode,
  $getState,
  $getStateChange,
  $setState,
  configExtension,
  createState,
  defineExtension,
  setDOMUnmanaged,
  type LexicalNode
} from "lexical"
import type { Parent, Root, RootContent } from "mdast"
import type { Construct, State } from "micromark-util-types"

/*
 * A callout: a box of blocks with an icon and a colour, the block icons
 * and colours the library's definitions use. Stored as
 *
 *   <callout icon="Rocket" color="#f16f7e">
 *
 *   …blocks…
 *
 *   </callout>
 *
 * read a line at a time, as ticket blocks are, so hand-written ones parse
 * without blank lines around the tags.
 */

export type CalloutLook = Readonly<{
  icon: BlockIconName | null
  color: string | null
}>

export const DEFAULT_CALLOUT_ICON: BlockIconName = "Lightbulb"

const isLibraryColor = Schema.is(LibraryColor)

const iconState = createState("icon", {
  parse: (value) => BLOCK_ICONS.find((icon) => icon === value) ?? null
})

const colorState = createState("color", {
  parse: (value) => (isLibraryColor(value) ? value : null)
})

const setTone = (element: HTMLElement, color: string | null) => {
  if (color === null) element.style.removeProperty("--callout-tone")
  else element.style.setProperty("--callout-tone", color)
}

export class CalloutNode extends QuoteContainerNode {
  $config() {
    return this.config("callout", {
      extends: QuoteContainerNode,
      stateConfigs: [
        { flat: true, stateConfig: iconState },
        { flat: true, stateConfig: colorState }
      ]
    })
  }

  getIcon() {
    return $getState(this, iconState)
  }

  getColor() {
    return $getState(this, colorState)
  }

  setLook(look: Partial<CalloutLook>) {
    const withIcon =
      look.icon === undefined ? this : $setState(this, iconState, look.icon)
    return look.color === undefined
      ? withIcon
      : $setState(withIcon, colorState, look.color)
  }

  // The icon and colour buttons are drawn by the editor (packages/ui) into
  // the chrome element; the blocks follow it.
  createDOM() {
    const element = document.createElement("div")
    element.className = "callout"
    setTone(element, this.getColor())
    const chrome = document.createElement("span")
    chrome.dataset.calloutChrome = ""
    chrome.contentEditable = "false"
    // Lexical's mutation observer leaves what React draws here alone.
    setDOMUnmanaged(chrome)
    element.append(chrome)
    return element
  }

  getDOMSlot(element: HTMLElement) {
    return super
      .getDOMSlot(element)
      .withAfter(element.querySelector("[data-callout-chrome]"))
  }

  updateDOM(previous: this, element: HTMLElement) {
    const color = $getStateChange(this, previous, colorState)
    if (color !== null) setTone(element, color[0])
    return false
  }
}

export const $createCalloutNode = (look: Partial<CalloutLook> = {}) =>
  $create(CalloutNode).setLook(look)

export const $isCalloutNode = (
  node: LexicalNode | null | undefined
): node is CalloutNode => node instanceof CalloutNode

const CALLOUT_OPEN = /^ {0,3}<callout((?:\s+[a-z]+="[^"]*")*)\s*>\s*$/
const CALLOUT_CLOSE = /^ {0,3}<\/callout>\s*$/

const attribute = (attributes: string, name: string) =>
  new RegExp(`\\s${name}="([^"]*)"`).exec(attributes)?.[1]

export const formatCallout = (look: CalloutLook, content: string) => {
  const attributes = [
    look.icon === null ? "" : ` icon="${look.icon}"`,
    look.color === null ? "" : ` color="${look.color}"`
  ].join("")
  return [`<callout${attributes}>`, content, "</callout>"]
    .filter((part) => part !== "")
    .join("\n\n")
}

type CalloutLine = Readonly<{
  type: "calloutLine"
  value: string
  position?: Parent["position"]
}>

type Callout = CalloutLook & {
  type: "callout"
  children: Array<RootContent>
  position?: Parent["position"]
  data?: Parent["data"]
}

declare module "mdast" {
  interface RootContentMap {
    callout: Callout
    calloutLine: CalloutLine
  }
}

declare module "micromark-util-types" {
  interface TokenTypeMap {
    calloutLine: "calloutLine"
  }
}

const calloutLine: Construct = {
  name: "calloutLine",
  add: "before",
  tokenize(effects, ok, nok) {
    let line = ""
    const inside: State = (code) => {
      if (code === null || code < -2) {
        if (!CALLOUT_OPEN.test(line) && !CALLOUT_CLOSE.test(line))
          return nok(code)
        effects.exit("calloutLine")
        return ok(code)
      }
      line += code < 0 ? " " : String.fromCodePoint(code)
      effects.consume(code)
      return inside
    }
    return (code) => {
      effects.enter("calloutLine")
      return inside(code)
    }
  }
}

const lookOf = (attributes: string) => {
  const icon = attribute(attributes, "icon")
  const color = attribute(attributes, "color")
  return {
    icon: BLOCK_ICONS.find((name) => name === icon) ?? null,
    color: color !== undefined && isWheelHex(color) ? color : null
  } satisfies CalloutLook
}

// The index of the line that closes the callout opened at `start`, past
// any callouts inside it, or -1.
const closingLine = (nodes: ReadonlyArray<RootContent>, start: number) => {
  let depth = 0
  for (let index = start; index < nodes.length; index++) {
    const node = nodes[index]
    if (node.type !== "calloutLine") continue
    depth += CALLOUT_OPEN.test(node.value) ? 1 : -1
    if (depth === 0) return index
  }
  return -1
}

// Pairs the callout lines among `nodes` into callouts, in callouts and
// ticket blocks too. A callout renders as a div in react-markdown.
const grouped = (nodes: ReadonlyArray<RootContent>) => {
  const children: Array<RootContent> = []
  for (let index = 0; index < nodes.length; index++) {
    const at = nodes[index]
    const node =
      at.type === "ticketBlock" ? { ...at, children: grouped(at.children) } : at
    const open =
      node.type === "calloutLine" ? CALLOUT_OPEN.exec(node.value) : null
    const end = open === null ? -1 : closingLine(nodes, index)
    const close = nodes[end]
    if (open === null || close === undefined) {
      children.push(node)
      continue
    }
    const look = lookOf(open[1])
    children.push({
      type: "callout",
      ...look,
      children: grouped(nodes.slice(index + 1, end)),
      position:
        node.position && close.position
          ? { start: node.position.start, end: close.position.end }
          : undefined,
      data: {
        hName: "div",
        hProperties: {
          className: ["callout"],
          dataIcon: look.icon ?? DEFAULT_CALLOUT_ICON,
          style:
            look.color === null ? undefined : `--callout-tone: ${look.color}`
        }
      }
    })
    index = end
  }
  return children
}

// The syntax, for the editor and for react-markdown (packages/ui).
export const calloutSyntax = {
  micromark: {
    flow: { 60: calloutLine }
  } satisfies MdastConfig["micromarkExtensions"][number],
  mdast: {
    enter: {
      calloutLine(token) {
        this.enter(
          { type: "calloutLine", value: this.sliceSerialize(token) },
          token
        )
      }
    },
    exit: {
      calloutLine(token) {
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

const $importCallout: MdastImportHandler<Callout> = (node, context) => {
  const blocks = context.importChildren(node)
  return $createCalloutNode(node).append(
    ...(blocks.length === 0 ? [$createParagraphNode()] : blocks)
  )
}

// A callout line left unpaired is text.
const $importCalloutLine: MdastImportHandler<CalloutLine> = (node) =>
  $createParagraphNode().append($createTextNode(node.value))

export const CalloutExtension = defineExtension({
  name: "@pp/callout",
  nodes: [CalloutNode],
  dependencies: [
    configExtension(MdastExtension, {
      micromarkExtensions: [calloutSyntax.micromark],
      mdastExtensions: [calloutSyntax.mdast],
      importRules: [
        { type: "callout", $import: $importCallout },
        { type: "calloutLine", $import: $importCalloutLine }
      ],
      exportRules: [
        {
          type: CalloutNode,
          $export: (node) =>
            $isCalloutNode(node)
              ? {
                  type: "html",
                  value: formatCallout(
                    { icon: node.getIcon(), color: node.getColor() },
                    $convertToMarkdownString(node)
                  )
                }
              : null
        }
      ]
    })
  ]
})
