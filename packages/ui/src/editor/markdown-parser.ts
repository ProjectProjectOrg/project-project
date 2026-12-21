import { calloutSyntax } from "@pp/editor-schema/callout-node"
import { detailsSyntax } from "@pp/editor-schema/details-node"
import { kbdSyntax } from "@pp/editor-schema/kbd-node"
import remarkGfm from "remark-gfm"
import remarkParse from "remark-parse"
import { unified, type Processor } from "unified"

// Callouts (`<callout icon="Rocket">`), toggles (`<details>`) and keys
// (`<kbd>`), read with the editor's syntax: callouts first, as the editor
// pairs them.
function remarkDocBlocks(this: Processor) {
  const data = this.data()
  data.micromarkExtensions = [
    ...(data.micromarkExtensions ?? []),
    calloutSyntax.micromark,
    detailsSyntax.micromark
  ]
  data.fromMarkdownExtensions = [
    ...(data.fromMarkdownExtensions ?? []),
    calloutSyntax.mdast,
    detailsSyntax.mdast,
    kbdSyntax.mdast
  ]
}

export const markdownPlugins = [remarkGfm, remarkDocBlocks]

const parser = unified().use(remarkParse).use(markdownPlugins)

export const parseMarkdown = (markdown: string) => parser.parse(markdown)
