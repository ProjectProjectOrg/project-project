import { DocId, type DocTree } from "@pp/shared"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import {
  ancestorsOf,
  canMoveUnder,
  docBranch,
  docTreeNodes,
  jumpRows,
  matchingDocs,
  visibleNodes,
  withAncestors,
  withDocMoved,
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
      pinned: false,
      space: { kind: "project" as const, projectSlug: "web" },
      canWrite: true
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

describe("visibleNodes", () => {
  it("lists the subpages of open pages only, each a level deeper", () => {
    const open = new Set([id("handbook")])
    expect(
      visibleNodes(docTreeNodes(docs), (each) => open.has(each)).map(
        ({ node, depth }) => [node.title, depth]
      )
    ).toEqual([
      ["About", 0],
      ["Handbook", 0],
      ["Deploy", 1],
      ["setup", 1]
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

describe("withAncestors", () => {
  it("keeps the pages that match a filter, under their parents", () => {
    const found = withAncestors(docs, matchingDocs(docs, " STAG "))
    expect(shape(docTreeNodes(found))).toEqual([
      ["Handbook", [["Deploy", ["Staging"]]]]
    ])
  })
})

describe("withoutDoc", () => {
  it("removes a page with its subpages", () => {
    expect(
      withoutDoc(docs, id("deploy00")).docs.map((doc) => doc.title)
    ).toEqual(["Handbook", "setup", "About"])
  })
})

describe("docBranch", () => {
  it("lists every page under the doc's top parent, from wherever it is opened", () => {
    const branch = [
      ["Handbook", 0],
      ["Deploy", 1],
      ["Staging", 2],
      ["setup", 1]
    ]
    for (const opened of ["handbook", "staging0"])
      expect(
        docBranch(docs, id(opened)).map(({ node, depth }) => [
          node.title,
          depth
        ])
      ).toEqual(branch)
  })

  it("is empty for a page with no parent and no subpages", () => {
    expect(docBranch(docs, id("about000"))).toEqual([])
  })
})

const rows = (filter: string) =>
  jumpRows(docs, filter).map(({ doc, depth, parent }) => [
    doc.title,
    depth,
    parent
  ])

describe("jumpRows", () => {
  it("shows the whole tree until something is typed", () => {
    expect(rows(" ")).toEqual([
      ["About", 0, null],
      ["Handbook", 0, null],
      ["Deploy", 1, null],
      ["Staging", 2, null],
      ["setup", 1, null]
    ])
  })

  it("shows only the matches, flat and with the page they sit under", () => {
    expect(rows("s")).toEqual([
      ["setup", 0, "Handbook"],
      ["Staging", 0, "Deploy"]
    ])
  })
})

describe("withDocMoved", () => {
  const pinned = {
    docs: docs.docs.map((doc) => ({ ...doc, pinned: true }))
  } satisfies DocTree

  it("takes the subpages along to the other space and unpins them in Personal", () => {
    const moved = withDocMoved(pinned, id("deploy00"), {
      parentId: null,
      targetSpace: "personal"
    })
    expect(
      moved.docs
        .filter((doc) => doc.space.kind === "personal")
        .map((doc) => [doc.title, doc.parentId, doc.pinned])
    ).toEqual([
      ["Deploy", null, false],
      ["Staging", "deploy00", false]
    ])
  })

  it("changes only the parent when the space stays the same", () => {
    const moved = withDocMoved(pinned, id("deploy00"), {
      parentId: id("about000")
    })
    expect(moved.docs.find((doc) => doc.title === "Deploy")).toEqual({
      ...pinned.docs[2],
      parentId: "about000"
    })
    expect(moved.docs.filter((doc) => doc.title !== "Deploy")).toEqual(
      pinned.docs.filter((doc) => doc.title !== "Deploy")
    )
  })
})
