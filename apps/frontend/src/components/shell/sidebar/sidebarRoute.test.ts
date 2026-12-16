import { describe, expect, it } from "vitest"

import {
  docsPanel,
  panelTransition,
  projectNavActive,
  sidebarScope,
  SidebarScope
} from "./sidebarRoute"

describe("sidebarScope", () => {
  it("keeps What's new active on the latest and earlier releases", () => {
    for (const path of ["/changelog", "/changelog/2026.11.23"]) {
      expect(sidebarScope(path, null, undefined)._tag).toBe("changelog")
    }
  })

  it("puts the inbox, my tickets and all projects in the dashboard scope", () => {
    const page = (path: string) => sidebarScope(path, "acme", undefined)
    expect(page("/orgs/acme/inbox")).toEqual(
      SidebarScope.dashboard({ page: "inbox" })
    )
    expect(page("/orgs/acme/my-tickets")).toEqual(
      SidebarScope.dashboard({ page: "mine" })
    )
    expect(page("/orgs/acme/projects")).toEqual(
      SidebarScope.dashboard({ page: "projects" })
    )
  })

  it("keeps org settings and profile out of every scope", () => {
    expect(
      sidebarScope("/settings/orgs/acme/general", "acme", undefined)
    ).toEqual(SidebarScope.none())
    expect(
      sidebarScope("/settings/profile/account", "acme", undefined)
    ).toEqual(SidebarScope.none())
  })

  it("scopes a project's settings to the project", () => {
    expect(
      sidebarScope(
        "/settings/orgs/acme/projects/web/workflow",
        "acme",
        undefined
      )
    ).toEqual(
      SidebarScope.project({
        slug: "web",
        route: { page: "settings", sub: "workflow" },
        viewing: null
      })
    )
  })

  it("lights Backlog on the backlog page", () => {
    expect(
      sidebarScope("/orgs/acme/projects/web/backlog", "acme", undefined)
    ).toEqual(
      SidebarScope.project({
        slug: "web",
        route: { page: "backlog", sub: null },
        viewing: null
      })
    )
  })

  it("views the ticket and lights Backlog, or Sprints when opened from one", () => {
    const plain = sidebarScope(
      "/orgs/acme/projects/web/tickets/WEB-3",
      "acme",
      undefined
    )
    expect(plain).toMatchObject({
      route: { page: "backlog" },
      viewing: { _tag: "ticket", ref: "WEB-3" }
    })
    const fromSprint = sidebarScope(
      "/orgs/acme/projects/web/tickets/WEB-3",
      "acme",
      "s1"
    )
    expect(fromSprint).toMatchObject({
      route: { page: "sprints", sub: "s1" },
      viewing: { _tag: "ticket", ref: "WEB-3" }
    })
  })

  it("views a sprint by id but not the current-sprint alias", () => {
    expect(
      sidebarScope("/orgs/acme/projects/web/sprints/G-4", "acme", undefined)
    ).toMatchObject({ viewing: { _tag: "sprint" } })
    expect(
      sidebarScope("/orgs/acme/projects/web/sprints/current", "acme", undefined)
    ).toMatchObject({ viewing: null })
  })
})

describe("projectNavActive", () => {
  it("lights Current for the running sprint and Sprints for any other", () => {
    expect(projectNavActive({ page: "sprints", sub: "s1" }, "s1", false)).toBe(
      "current"
    )
    expect(projectNavActive({ page: "sprints", sub: "s2" }, "s1", false)).toBe(
      "sprints"
    )
  })

  it("leaves the nav dark when a pinned row is the current page", () => {
    expect(projectNavActive({ page: "backlog", sub: null }, null, true)).toBe(
      null
    )
  })
})

describe("panelTransition", () => {
  const order = ["dash", "atlas", "billing"]

  it("moves up when the new rail item is below the old one", () => {
    expect(panelTransition("dash", "billing", order)).toBe("up")
    expect(panelTransition("billing", "atlas", order)).toBe("down")
  })

  it("drills forward into settings and back out of it", () => {
    expect(panelTransition("atlas", "settings", order)).toBe("forward")
    expect(panelTransition("settings", "dash", order)).toBe("back")
  })

  it("drills into a project's docs and back, and swaps between projects' docs in place", () => {
    expect(panelTransition("atlas", docsPanel("atlas"), order)).toBe("forward")
    expect(panelTransition(docsPanel("atlas"), "atlas", order)).toBe("back")
    expect(
      panelTransition(docsPanel("atlas"), docsPanel("billing"), order)
    ).toBe("none")
  })
})
