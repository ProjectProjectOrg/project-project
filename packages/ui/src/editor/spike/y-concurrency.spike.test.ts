// @vitest-environment jsdom
import { describe, expect, it } from "vitest"

import { clientMarkdown, createClient, fixture, seed } from "./y-harness"
import {
  createNetwork,
  joinBefore,
  settle,
  splitAt,
  toggleChecked,
  typeAt
} from "./y-network"

const pair = () => {
  const state = seed(fixture)
  const a = createClient(state)
  const b = createClient(state)
  const network = createNetwork([a.doc, b.doc])
  const sync = async () => {
    network.flush()
    await settle()
    network.flush()
    await settle()
  }
  const both = () => {
    const left = clientMarkdown(a.editor)
    const right = clientMarkdown(b.editor)
    expect(left).toBe(right)
    return left
  }
  return { a, b, sync, both }
}

describe("two clients editing offline, then syncing", () => {
  it("keeps typing in a paragraph the other client split", async () => {
    const { a, b, sync, both } = pair()
    typeAt(a.editor, "the plan of record", " TYPEDBYA")
    splitAt(b.editor, "This page is the plan")
    await sync()
    const out = both()
    expect(out).toContain("the plan of record TYPEDBYA")
    expect(out).toContain("twice. Tickets say")
    expect(out).toMatch(/why the project is shaped the way it is\*\*\. \n\nThis page/)
  })

  it("keeps typing in a paragraph the other client joined into the previous one", async () => {
    const { a, b, sync, both } = pair()
    typeAt(a.editor, "Last reviewed after the discussion", " TYPEDBYA")
    joinBefore(b.editor, "Owner: ")
    await sync()
    const out = both()
    expect(out).toContain("Last reviewed after the discussion TYPEDBYA")
    expect(out).toMatch(/\(mention:ticket\/PP-20\)\.Owner: /)
  })

  it("keeps both edits to the same list item: text and checkbox", async () => {
    const { a, b, sync, both } = pair()
    typeAt(a.editor, "Round-trip every node type", " TYPEDBYA")
    toggleChecked(b.editor, "Round-trip every node type")
    await sync()
    expect(both()).toContain("- [x] Round-trip every node type TYPEDBYA")
  })

  it("keeps typing in two cells of the same table row", async () => {
    const { a, b, sync, both } = pair()
    typeAt(a.editor, "Tester", " ALPHA")
    typeAt(b.editor, "Move and delete", " BRAVO")
    await sync()
    const out = both()
    expect(out).toContain("Tester ALPHA")
    expect(out).toContain("Move and delete BRAVO")
  })

  it("keeps typing at the same spot from both clients", async () => {
    const { a, b, sync, both } = pair()
    typeAt(a.editor, "Questions go in", " ALPHA")
    typeAt(b.editor, "Questions go in", " BRAVO")
    await sync()
    const out = both()
    expect(out).toContain("ALPHA")
    expect(out).toContain("BRAVO")
  })

  it("keeps edits inside a named block from both clients", async () => {
    const { a, b, sync, both } = pair()
    typeAt(a.editor, "which sets the bar", " ALPHA")
    toggleChecked(b.editor, "Every change to a doc is in its history")
    await sync()
    const out = both()
    expect(out).toContain("which sets the bar ALPHA")
    expect(out).toContain("- [x] Every change to a doc is in its history")
    expect(out).toContain('<block type="context">')
  })
})
