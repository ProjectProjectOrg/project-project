import { TypeKey } from "@pp/shared"
import { describe, expect, it } from "vitest"

import {
  canHaveParent,
  canHoldChildren,
  canJoinSprint,
  EPIC_TYPE
} from "./hierarchy"

const otherTypes = [
  TypeKey.make("feat"),
  TypeKey.make("bug"),
  TypeKey.make("chore"),
  TypeKey.make("incident"),
  null
]

describe("canHaveParent and canJoinSprint", () => {
  it("exclude epics and allow every other type", () => {
    expect(canHaveParent(EPIC_TYPE)).toBe(false)
    expect(canJoinSprint(EPIC_TYPE)).toBe(false)
    expect(otherTypes.every((type) => canHaveParent(type))).toBe(true)
    expect(otherTypes.every((type) => canJoinSprint(type))).toBe(true)
  })
})

describe("canHoldChildren", () => {
  it("lets an epic hold tickets", () => {
    expect(canHoldChildren({ type: TypeKey.make("epic") }, null)).toBe(true)
  })

  it("lets a ticket without a parent hold sub-tickets", () => {
    expect(canHoldChildren({ type: TypeKey.make("feat") }, null)).toBe(true)
    expect(canHoldChildren({ type: TypeKey.make("feat") }, undefined)).toBe(
      true
    )
  })

  it("lets a ticket under an epic hold sub-tickets", () => {
    expect(
      canHoldChildren(
        { type: TypeKey.make("feat") },
        { type: TypeKey.make("epic") }
      )
    ).toBe(true)
  })

  it("stops a sub-ticket from holding sub-tickets", () => {
    expect(
      canHoldChildren(
        { type: TypeKey.make("bug") },
        { type: TypeKey.make("feat") }
      )
    ).toBe(false)
  })
})
