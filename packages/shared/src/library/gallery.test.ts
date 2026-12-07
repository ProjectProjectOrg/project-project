import { describe, expect, it } from "vitest"

import {
  parseTicketBlocks,
  TicketBlockSegment,
  validateTicketBlocks
} from "../tickets/blocks"
import { GALLERY_BLOCKS, GALLERY_TYPES } from "./gallery"
import { BLOCK_ICONS } from "./icons"
import {
  EMPTY_LAYER,
  GALLERY_LAYER,
  blockLookupFor,
  expandType,
  resolveLibrary
} from "./resolve"

const galleryLookup = blockLookupFor(
  resolveLibrary({ org: GALLERY_LAYER, project: null }, false, EMPTY_LAYER)
)

const blockTypesOf = (markdown: string) =>
  parseTicketBlocks(markdown).flatMap((segment) =>
    TicketBlockSegment.$is("block")(segment) ? [segment.type] : []
  )

describe("gallery blocks", () => {
  it("uses curated icons only", () => {
    for (const item of [...GALLERY_BLOCKS, ...GALLERY_TYPES]) {
      expect(BLOCK_ICONS).toContain(item.icon)
    }
  })

  it("keeps block markup out of definitions and passes validation", () => {
    for (const block of GALLERY_BLOCKS) {
      expect(block.content).not.toContain("<block")
      expect(validateTicketBlocks(block.content)).toEqual([])
    }
  })
})

describe("gallery types", () => {
  it("references gallery blocks only, in valid markup", () => {
    const keys = GALLERY_BLOCKS.map((block) => block.key)
    for (const type of GALLERY_TYPES) {
      expect(validateTicketBlocks(type.body)).toEqual([])
      for (const blockType of blockTypesOf(type.body))
        expect(keys).toContain(blockType)
    }
  })

  it.each(GALLERY_TYPES.map((type) => [type.key, type] as const))(
    "expands %s to a clean body with every block",
    (_key, type) => {
      const expanded = expandType(type, galleryLookup)

      expect(validateTicketBlocks(expanded)).toEqual([])
      expect(expanded).not.toContain("{{")
      expect(blockTypesOf(expanded)).toEqual(blockTypesOf(type.body))
    }
  )
})
