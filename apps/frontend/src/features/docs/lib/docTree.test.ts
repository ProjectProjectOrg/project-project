import { DocId, type DocTree } from "@pp/shared"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import {
  ancestorsOf,
  canMoveUnder,
  docTreeNodes,
  withoutDoc,
  type DocNode
} from "./docTree"

const id = Schema.decodeUnknownSync(DocId)

const tree = (docs: ReadonlyArray<readonly [string, string | null, string]>) =>
  ({
    docs: docs.map(([docId, parentId, title]) => ({
      id: id(docId),
      parentId: parentId === null ? null : id(parentId),
      title,
      updatedAt: null,
      pinned: false
    }))
  }) satisfies DocTree

const docs = tree([
  ["handbook", null, "Handbook"],
  ["setup000", "handbook", "setup"],
  ["deploy00", "handbook", "Deploy"],
  ["staging0", "deploy00", "Staging"],
  ["about000", null, "About"]
])

const shape: (nodes: ReadonlyArray<DocNode>) => ReadonlyArray<unknown> = (
  nodes
) =>
  nodes.map((node) =>
    node.children.length === 0 ? node.title : [node.title, shape(node.children)]
  )

describe("docTreeNodes", () => {
  it("nests pages under their parent, by title in any letter case", () => {
    expect(shape(docTreeNodes(docs))).toEqual([
      "About",
      ["Handbook", [["Deploy", ["Staging"]], "setup"]]
    ])
  })
})

describe("ancestorsOf", () => {
  it("lists a page's parents from the top down", () => {
    expect(ancestorsOf(docs, id("staging0")).map((doc) => doc.title)).toEqual([
      "Handbook",
      "Deploy"
    ])
  })
})

describe("canMoveUnder", () => {
  it("refuses the page itself, its own subpages and where it already is", () => {
    expect(canMoveUnder(docs, id("handbook"), id("handbook"))).toBe(false)
    expect(canMoveUnder(docs, id("handbook"), id("staging0"))).toBe(false)
    expect(canMoveUnder(docs, id("deploy00"), id("handbook"))).toBe(false)
    expect(canMoveUnder(docs, id("deploy00"), null)).toBe(true)
    expect(canMoveUnder(docs, id("staging0"), id("about000"))).toBe(true)
  })

  it("refuses a place that would nest pages more than three levels deep", () => {
    expect(canMoveUnder(docs, id("about000"), id("staging0"))).toBe(false)
    expect(canMoveUnder(docs, id("deploy00"), id("about000"))).toBe(true)
    expect(canMoveUnder(docs, id("handbook"), id("about000"))).toBe(false)
  })
})

describe("withoutDoc", () => {
  it("removes a page with its subpages", () => {
    expect(
      withoutDoc(docs, id("deploy00")).docs.map((doc) => doc.title)
    ).toEqual(["Handbook", "setup", "About"])
  })
})
