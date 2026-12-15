import { makeTicket } from "@pp/shared/tickets/testing"
import { describe, expect, it } from "vitest"

import {
  ESTIMATED_CARD_HEIGHT,
  draftSlots,
  estimateCardHeight,
  withKeptIndexes
} from "./draftSlots"

describe("draftSlots", () => {
  it("shifts the tickets at and after the draft down one slot", () => {
    const { ticketIndexOf, slotIndexOf } = draftSlots(1)

    expect([0, 1, 2].map(slotIndexOf)).toEqual([0, 2, 3])
    expect([0, 2, 3].map(ticketIndexOf)).toEqual([0, 1, 2])
  })

  it("maps one to one without a draft", () => {
    const { ticketIndexOf, slotIndexOf } = draftSlots(-1)

    expect([0, 1].map(slotIndexOf)).toEqual([0, 1])
    expect([0, 1].map(ticketIndexOf)).toEqual([0, 1])
  })
})

describe("withKeptIndexes", () => {
  it("adds kept rows outside the visible range, in order", () => {
    expect(withKeptIndexes([3, 4, 5], [9, -1, 4, 0])).toEqual([0, 3, 4, 5, 9])
  })
})

describe("estimateCardHeight", () => {
  it("returns base height without expanded sub-tickets", () => {
    const parent = makeTicket({ subTicketCount: 3 })
    expect(estimateCardHeight(undefined, true)).toBe(ESTIMATED_CARD_HEIGHT)
    expect(estimateCardHeight(parent, false)).toBe(ESTIMATED_CARD_HEIGHT)
  })

  it("adds visible sub-ticket lines and overflow row when expanded", () => {
    const three = makeTicket({ subTicketCount: 3 })
    const five = makeTicket({ subTicketCount: 5 })
    expect(estimateCardHeight(three, true)).toBe(
      ESTIMATED_CARD_HEIGHT + 15 + 3 * 36
    )
    expect(estimateCardHeight(five, true)).toBe(
      ESTIMATED_CARD_HEIGHT + 15 + 4 * 36
    )
  })
})
