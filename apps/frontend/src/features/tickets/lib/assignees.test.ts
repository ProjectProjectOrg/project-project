import { Member } from "@pp/shared"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { m } from "@/paraglide/messages"

import { assigneeOptions, resolveAssignees, unassignAll } from "./assignees"

const decodeMember = Schema.decodeSync(Member)

const member = (id: string, name: string) =>
  decodeMember({
    id,
    name,
    email: `${id}@example.com`,
    username: null,
    image: `https://example.com/${id}.png`,
    role: "developer"
  })

const ana = member("ana", "Ana")
const me = member("me", "Me")

describe("resolveAssignees", () => {
  it("shows a member's T3 Code under its owner's name and photo", () => {
    expect(resolveAssignees(["agent:t3code:ana"], [ana])).toEqual([
      {
        id: "agent:t3code:ana",
        name: m.tickets_assignee_t3code({ name: "Ana" }),
        email: ana.email,
        username: null,
        image: ana.image
      }
    ])
  })
})

describe("assigneeOptions", () => {
  it("offers only the viewer's own T3 Code, right after them, once it's connected", () => {
    expect(
      assigneeOptions([ana, me], "me", true, []).map((option) => option.id)
    ).toEqual(["ana", "me", "agent:t3code:me"])
    expect(
      assigneeOptions([ana, me], "me", false, []).map((option) => option.id)
    ).toEqual(["ana", "me"])
  })

  it("keeps offering the viewer's T3 Code while it's assigned, so it can be removed", () => {
    expect(
      assigneeOptions([me], "me", false, ["agent:t3code:me"]).map(
        (option) => option.id
      )
    ).toEqual(["me", "agent:t3code:me"])
  })
})

describe("unassignAll", () => {
  it("removes everyone on every ticket except other members' T3 Code", () => {
    expect(
      unassignAll(
        [
          ["ana", "agent:t3code:ana", "agent:t3code:me"],
          ["ana", "bo"]
        ],
        "me"
      )
    ).toEqual({ remove: ["ana", "agent:t3code:me", "bo"] })
  })
})
