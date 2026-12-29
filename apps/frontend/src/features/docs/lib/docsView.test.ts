import {
  DocId,
  DocTitle,
  DocTree,
  PinOrderKey,
  SidebarPin,
  type DocSpaceRef,
  type DocSummary
} from "@pp/shared"
import * as Schema from "effect/Schema"
import { expect, it } from "vitest"

import { cardDocs } from "./docsView"

const decodeTree = Schema.decodeUnknownSync(DocTree)

const personal: DocSpaceRef = { kind: "personal" }
const general: DocSpaceRef = { kind: "general" }

const doc = (
  id: string,
  title: string,
  space: DocSpaceRef,
  pinned: boolean
) => ({
  id,
  parentId: null,
  title,
  updatedAt: null,
  pinned,
  space,
  canWrite: true
})

const tree = decodeTree({
  docs: [
    doc("mynotes0", "Notes", personal, false),
    doc("scratch0", "Scratch", personal, false),
    doc("handbook", "Handbook", general, true),
    doc("policies", "Policies", general, false),
    doc("benefits", "Benefits", general, true)
  ]
})

const pin = (ref: string, orderKey: string, space: DocSpaceRef) =>
  SidebarPin.cases.doc.make({
    projectSlug: null,
    ref: DocId.make(ref),
    orderKey: PinOrderKey.make(orderKey),
    doc: { title: DocTitle.make(ref), space }
  })

const pins = [
  pin("policies", "a0", general),
  pin("handbook", "a1", general),
  pin("mynotes0", "a2", personal)
]

const titles = (docs: ReadonlyArray<DocSummary>) =>
  docs.map(({ title }) => title)

it("shows your pins first on the home page, and each doc once", () => {
  expect(titles(cardDocs(tree, { kind: "home" }, pins))).toEqual([
    "Policies",
    "Handbook",
    "Notes",
    "Benefits"
  ])
})

it("shows your own pins in the personal space, and everyone's elsewhere", () => {
  expect(
    titles(cardDocs(tree, { kind: "space", space: personal }, pins))
  ).toEqual(["Notes"])
  expect(
    titles(cardDocs(tree, { kind: "space", space: general }, pins))
  ).toEqual(["Benefits", "Handbook"])
})
