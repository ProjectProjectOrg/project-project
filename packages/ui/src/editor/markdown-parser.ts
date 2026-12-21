import { calloutSyntax } from "@pp/editor-schema/callout-node"
import remarkGfm from "remark-gfm"
import remarkParse from "remark-parse"
import { unified, type Processor } from "unified"

// Callouts (`<callout icon="Rocket">`), read with the editor's syntax.
function remarkCallouts(this: Processor) {
  const data = this.data()
  data.micromarkExtensions = [
    ...(data.micromarkExtensions ?? []),
    calloutSyntax.micromark
  ]
  data.fromMarkdownExtensions = [
    ...(data.fromMarkdownExtensions ?? []),
    calloutSyntax.mdast
  ]
}

export const markdownPlugins = [remarkGfm, remarkCallouts]

const parser = unified().use(remarkParse).use(markdownPlugins)

export const parseMarkdown = (markdown: string) => parser.parse(markdown)
