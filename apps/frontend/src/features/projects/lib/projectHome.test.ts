import { Group } from "@pp/shared"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { projectHomeTarget } from "./projectHome"

const decodeGroup = Schema.decodeSync(Group)

const sprint = (
  id: string,
  startsAt: string | null,
  completedAt: string | null = null
) =>
  decodeGroup({
    id,
    name: id,
    kind: "sprint",
    tickets: [],
    color: "#777777",
    startsAt,
    endsAt: null,
    completedAt,
    createdBy: "viewer",
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01"
  })

const params = { orgSlug: "acme", slug: "web" }

describe("projectHomeTarget", () => {
  it("opens the running sprint", () => {
    const running = sprint("G-2", "2026-01-01")
    expect(
      projectHomeTarget(params, {}, [sprint("G-3", "2099-01-01"), running])
    ).toEqual({
      to: "/orgs/$orgSlug/projects/$slug/sprints/$groupId",
      params: { ...params, groupId: running.id }
    })
  })

  it("opens the backlog when no sprint is running", () => {
    const sprints = [
      sprint("G-1", "2026-01-01", "2026-02-01"),
      sprint("G-2", "2099-01-01"),
      sprint("G-3", null)
    ]
    for (const list of [sprints, [], null]) {
      expect(projectHomeTarget(params, {}, list)).toEqual({
        to: "/orgs/$orgSlug/projects/$slug/backlog",
        params,
        search: {}
      })
    }
  })

  it("keeps backlog filters from an old project link on the backlog", () => {
    const search = { view: "board", assignee: ["mine"] } as const
    expect(
      projectHomeTarget(params, search, [sprint("G-2", "2026-01-01")])
    ).toEqual({
      to: "/orgs/$orgSlug/projects/$slug/backlog",
      params,
      search
    })
  })
})
