import remarkParse from "remark-parse"
import { unified } from "unified"
import { expect, it } from "vitest"

import { markdownPlugins } from "./markdown-parser"

it("reads a callout for rendering, with its icon and colour", () => {
  const processor = unified().use(remarkParse).use(markdownPlugins)
  const tree = processor.parse(
    '<callout icon="Rocket" color="#f16f7e">\nLaunch first.\n</callout>'
  )
  expect(tree.children[0]).toMatchObject({
    data: {
      hName: "div",
      hProperties: { dataIcon: "Rocket", style: "--callout-tone: #f16f7e" }
    },
    children: [{ type: "paragraph", children: [{ value: "Launch first." }] }]
  })
})
