import { describe, expect, it } from "vitest"

import {
  DOCS_PANEL,
  panelTransition,
  projectNavActive,
  railOrder,
  sidebarScope,
  SidebarScope
} from "./sidebarRoute"

const page = (path: string) => sidebarScope(path, "acme", {})

describe("sidebarScope", () => {
  it("keeps What's new active on the latest and earlier releases", () => {
    for (const path of ["/changelog", "/changelog/2026.11.23"]) {
      expect(sidebarScope(path, null, {})._tag).toBe("changelog")
    }
  })

  it("puts the inbox, my tickets and all projects in the dashboard scope", () => {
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
    expect(sidebarScope("/settings/orgs/acme/general", "acme", {})).toEqual(
      SidebarScope.none()
    )
    expect(sidebarScope("/settings/profile/account", "acme", {})).toEqual(
      SidebarScope.none()
    )
  })

  it("scopes a project's settings to the project", () => {
    expect(
      sidebarScope("/settings/orgs/acme/projects/web/workflow", "acme", {})
    ).toEqual(
      SidebarScope.project({
        slug: "web",
        route: { page: "settings", sub: "workflow" },
        viewing: null
      })
    )
  })

  it("lights Backlog on the backlog page", () => {
    expect(sidebarScope("/orgs/acme/projects/web/backlog", "acme", {})).toEqual(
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
      {}
    )
    expect(plain).toMatchObject({
      route: { page: "backlog" },
      viewing: { _tag: "ticket", ref: "WEB-3" }
    })
    const fromSprint = sidebarScope(
      "/orgs/acme/projects/web/tickets/WEB-3",
      "acme",
      { sprint: "s1" }
    )
    expect(fromSprint).toMatchObject({
      route: { page: "sprints", sub: "s1" },
      viewing: { _tag: "ticket", ref: "WEB-3" }
    })
  })

  it("puts the Docs pages and an open doc in the docs scope", () => {
    expect(sidebarScope("/orgs/acme/docs", "acme", {})).toEqual(
      SidebarScope.docs({ page: "home", viewing: null })
    )
    expect(sidebarScope("/orgs/acme/docs/general", "acme", {})).toEqual(
      SidebarScope.docs({ page: "general", viewing: null })
    )
    expect(sidebarScope("/orgs/acme/docs/abcd1234", "acme", {})).toMatchObject({
      _tag: "docs",
      page: null,
      viewing: "abcd1234"
    })
  })

  it("keeps a doc opened from a project in that project, on Docs", () => {
    expect(
      sidebarScope("/orgs/acme/docs/abcd1234", "acme", { project: "web" })
    ).toMatchObject({
      _tag: "project",
      slug: "web",
      route: { page: "docs" },
      viewing: { _tag: "doc", ref: "abcd1234" }
    })
  })

  it("views a sprint by id but not the current-sprint alias", () => {
    expect(
      sidebarScope("/orgs/acme/projects/web/sprints/G-4", "acme", {})
    ).toMatchObject({ viewing: { _tag: "sprint" } })
    expect(
      sidebarScope("/orgs/acme/projects/web/sprints/current", "acme", {})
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

  it("puts Docs between the dashboard and the projects", () => {
    const rail = railOrder([{ slug: "atlas" }])
    expect(panelTransition("dash", DOCS_PANEL, rail)).toBe("up")
    expect(panelTransition("atlas", DOCS_PANEL, rail)).toBe("down")
  })
})
