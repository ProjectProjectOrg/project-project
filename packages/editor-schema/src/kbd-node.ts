import {
  MdastExtension,
  type MdastConfig,
  type MdastImportHandler
} from "@lexical/mdast"
import {
  $create,
  configExtension,
  defineExtension,
  ElementNode,
  type LexicalNode
} from "lexical"
import type { Parent, RootContent } from "mdast"

/*
 * A key, as in "press <kbd>Ctrl</kbd> + <kbd>R</kbd>": text drawn as a
 * keycap, stored as the HTML GitHub draws one from.
 */

export class KbdNode extends ElementNode {
  $config() {
    return this.config("kbd", {
      extends: ElementNode,
      children: "inline",
      // Two keys side by side stay two keys (Ctrl, R), so they never merge.
      inline: true
    })
  }

  createDOM() {
    return document.createElement("kbd")
  }

  updateDOM() {
    return false
  }

  isInline() {
    return true
  }

  canBeEmpty() {
    return false
  }

  // Typing at either edge of a key goes beside it, not into it.
  canInsertTextBefore() {
    return false
  }

  canInsertTextAfter() {
    return false
  }
}

export const $createKbdNode = () => $create(KbdNode)

export const $isKbdNode = (
  node: LexicalNode | null | undefined
): node is KbdNode => node instanceof KbdNode

type Kbd = {
  type: "kbd"
  children: Array<RootContent>
  position?: Parent["position"]
  data: Parent["data"]
}

declare module "mdast" {
  interface PhrasingContentMap {
    kbd: Kbd
  }
  interface RootContentMap {
    kbd: Kbd
  }
}

const isTag = (node: RootContent, tag: string) =>
  node.type === "html" && node.value.trim().toLowerCase() === tag

// Pairs each `<kbd>` with the next `</kbd>` beside it into a key, anywhere
// text is; a tag left unpaired stays text.
const paired = (node: Parent) => {
  for (const child of node.children) if ("children" in child) paired(child)
  for (let index = 0; index < node.children.length; index++) {
    if (!isTag(node.children[index], "<kbd>")) continue
    const end = node.children.findIndex(
      (child, at) => at > index && isTag(child, "</kbd>")
    )
    if (end <= index + 1) continue
    node.children.splice(index, end - index + 1, {
      type: "kbd",
      children: node.children.slice(index + 1, end),
      data: { hName: "kbd" }
    })
  }
}

// The syntax, for the editor and for react-markdown (packages/ui).
export const kbdSyntax = {
  mdast: {
    transforms: [paired]
  } satisfies MdastConfig["mdastExtensions"][number]
}

const $importKbd: MdastImportHandler<Kbd> = (node, context) =>
  $createKbdNode().append(...context.importChildren(node))

export const KbdExtension = defineExtension({
  name: "@pp/kbd",
  nodes: [KbdNode],
  dependencies: [
    configExtension(MdastExtension, {
      mdastExtensions: [kbdSyntax.mdast],
      importRules: [{ type: "kbd", $import: $importKbd }],
      exportRules: [
        {
          type: KbdNode,
          $export: (node, context) => [
            { type: "html", value: "<kbd>" },
            ...context.exportInline(node),
            { type: "html", value: "</kbd>" }
          ]
        }
      ]
    })
  ]
})
