import { DocId, DocPath, type DocTree } from "@pp/shared"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import {
  docTreeNodes,
  droppedPath,
  freeDocPath,
  withFolderMoved,
  withoutFolder,
  type DocNode
} from "./docTree"

const id = Schema.decodeUnknownSync(DocId)
const path = Schema.decodeUnknownSync(DocPath)

const tree = (
  docs: ReadonlyArray<readonly [string, string]>,
  folders: ReadonlyArray<string> = []
) =>
  ({
    docs: docs.map(([docId, docPath]) => ({
      id: id(docId),
      path: path(docPath)
    })),
    folders: folders.map((folder) => path(folder))
  }) satisfies DocTree

const shape: (nodes: ReadonlyArray<DocNode>) => ReadonlyArray<unknown> = (
  nodes
) =>
  nodes.map((node) =>
    node.kind === "doc" ? node.name : [node.name, shape(node.children)]
  )

describe("docTreeNodes", () => {
  it("lists folders before docs, by name in any letter case, including folders only docs imply", () => {
    const nodes = docTreeNodes(
      tree(
        [
          ["aaaaaaaa", "zebra"],
          ["bbbbbbbb", "Apple"],
          ["cccccccc", "guides/setup/install"]
        ],
        ["Empty"]
      )
    )
    expect(shape(nodes)).toEqual([
      ["Empty", []],
      ["guides", [["setup", ["install"]]]],
      "Apple",
      "zebra"
    ])
  })
})

describe("withFolderMoved", () => {
  it("moves the folder and everything in it, leaving folders that only share a prefix", () => {
    const moved = withFolderMoved(
      tree(
        [
          ["aaaaaaaa", "Guides/one"],
          ["bbbbbbbb", "Guides/Deep/two"],
          ["cccccccc", "Guides2/three"]
        ],
        ["Guides", "Guides/Deep", "Guides2"]
      ),
      path("Guides"),
      path("Archive/Guides")
    )
    expect(moved.docs.map((doc) => doc.path)).toEqual([
      "Archive/Guides/one",
      "Archive/Guides/Deep/two",
      "Guides2/three"
    ])
    expect(moved.folders).toEqual([
      "Archive/Guides",
      "Archive/Guides/Deep",
      "Guides2",
      "Archive"
    ])
  })
})

describe("withoutFolder", () => {
  it("removes the folder with everything in it", () => {
    const left = withoutFolder(
      tree(
        [
          ["aaaaaaaa", "Old/one"],
          ["bbbbbbbb", "Older/two"]
        ],
        ["Old", "Old/Inner", "Older"]
      ),
      path("Old")
    )
    expect(left).toEqual(tree([["bbbbbbbb", "Older/two"]], ["Older"]))
  })
})

describe("droppedPath", () => {
  it("moves a doc or folder into another folder or the top, keeping its name", () => {
    expect(droppedPath({ kind: "doc", path: "Guides/setup" }, "Archive")).toBe(
      "Archive/setup"
    )
    expect(droppedPath({ kind: "folder", path: "Guides/Old" }, null)).toBe(
      "Old"
    )
  })

  it("refuses a drop that changes nothing or puts a folder inside itself", () => {
    expect(droppedPath({ kind: "doc", path: "Guides/setup" }, "Guides")).toBe(
      null
    )
    expect(droppedPath({ kind: "folder", path: "Guides" }, "Guides")).toBe(null)
    expect(droppedPath({ kind: "folder", path: "Guides" }, "Guides/Deep")).toBe(
      null
    )
  })
})

describe("freeDocPath", () => {
  it("takes the first name in the folder no doc or folder has, in any letter case", () => {
    const docs = tree(
      [
        ["aaaaaaaa", "guides/untitled"],
        ["bbbbbbbb", "Untitled 3"]
      ],
      ["guides/Untitled 2"]
    )
    expect(freeDocPath(docs, "guides", "Untitled")).toBe("guides/Untitled 3")
    expect(freeDocPath(docs, null, "Untitled")).toBe("Untitled")
  })
})
