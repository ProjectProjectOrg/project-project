import {
  PersonalViewId,
  PinOrderKey,
  SharedView,
  SidebarPin,
  Slug,
  TicketListQuery,
  ViewDefinition,
  ViewKey,
  ViewSettings
} from "@pp/shared"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import {
  findSavedView,
  isDefaultView,
  sameSettings,
  settingsOf,
  viewTarget,
  withSharedViews,
  type LiveView
} from "./savedViews"

const query = Schema.decodeUnknownSync(TicketListQuery)
const settings = Schema.decodeUnknownSync(ViewSettings)
const sharedView = Schema.decodeUnknownSync(SharedView)
const decodeDefinition = Schema.decodeUnknownSync(ViewDefinition)
const website = Slug.make("website")

const backlog = (overrides: Partial<Extract<LiveView, { opens: "backlog" }>>) =>
  ({
    opens: "backlog",
    layout: "list",
    grouping: "sprint",
    query: query({}),
    ...overrides
  }) satisfies LiveView

const sprintView = (filter: TicketListQuery) =>
  ({
    opens: "current-sprint",
    layout: "board",
    query: filter
  }) satisfies LiveView

const PERSONAL_ID = "8354b35c-fcbd-4ea2-b4ab-b43ed48b7e80"

describe("saved views", () => {
  it("finds a shared view by key before a personal view by id", () => {
    const shared = [
      sharedView({
        key: "client-bugs",
        orderKey: "a0",
        name: "Client bugs",
        settings: {
          opens: "backlog",
          layout: "list",
          grouping: "status",
          filter: {},
          sort: { key: "manual", dir: "asc" }
        }
      })
    ]
    const pins = [
      SidebarPin.cases.personalView.make({
        projectSlug: website,
        ref: PersonalViewId.make(PERSONAL_ID),
        orderKey: PinOrderKey.make("a0"),
        view: decodeDefinition({
          name: "Mine",
          settings: {
            opens: "current-sprint",
            layout: "board",
            filter: { assignee: ["mine"] },
            sort: { key: "manual", dir: "asc" }
          }
        })
      })
    ]
    expect(findSavedView("client-bugs", shared, pins, "website")).toMatchObject(
      {
        kind: "shared",
        view: { name: "Client bugs" }
      }
    )
    expect(findSavedView(PERSONAL_ID, shared, pins, "website")).toMatchObject({
      kind: "personal",
      view: { name: "Mine" }
    })
    expect(findSavedView(PERSONAL_ID, shared, pins, "other")).toBeNull()
  })

  it("shows pinned shared views as the views list has them, until it loads", () => {
    const definition = {
      settings: {
        opens: "backlog",
        layout: "list",
        grouping: "status",
        filter: {},
        sort: { key: "manual", dir: "asc" }
      }
    }
    const pinned = (ref: string, name: string) =>
      SidebarPin.cases.view.make({
        projectSlug: website,
        ref: ViewKey.make(ref),
        orderKey: PinOrderKey.make("a0"),
        view: decodeDefinition({ ...definition, name })
      })
    const pins = [pinned("renamed", "Old name"), pinned("deleted", "Gone")]
    const shared = [
      sharedView({
        ...definition,
        key: "renamed",
        orderKey: "a0",
        name: "New name"
      })
    ]
    expect(withSharedViews(pins, shared)).toMatchObject([
      { ref: "renamed", view: { name: "New name" } }
    ])
    expect(withSharedViews(pins, null)).toBe(pins)
  })

  it("drops the running sprint from a current sprint view's filter", () => {
    expect(
      settingsOf(sprintView(query({ groupId: ["G-4"], assignee: ["mine"] })))
    ).toEqual({
      opens: "current-sprint",
      layout: "board",
      filter: { assignee: ["mine"] },
      sort: { key: "manual", dir: "asc" },
      q: undefined
    })
  })

  it("treats filter order and empty values as unchanged", () => {
    const saved = settings({
      opens: "backlog",
      layout: "list",
      grouping: "sprint",
      filter: { assignee: ["mine", "unassigned"] },
      sort: { key: "manual", dir: "asc" }
    })
    const live = settingsOf(
      backlog({
        query: query({ assignee: ["unassigned", "mine"], tags: [], q: "" })
      })
    )
    expect(sameSettings(saved, live)).toBe(true)
    expect(sameSettings(saved, settingsOf(backlog({ grouping: "epic" })))).toBe(
      false
    )
  })

  it("ignores a status filter on a board, which has a column per status", () => {
    const withStatus = settings({
      opens: "current-sprint",
      layout: "board",
      filter: { status: ["todo"] },
      sort: { key: "manual", dir: "asc" }
    })
    expect(sameSettings(withStatus, settingsOf(sprintView(query({}))))).toBe(
      true
    )
  })

  it("counts filters, sort, grouping and a backlog board as changes from the default", () => {
    expect(isDefaultView(backlog({}))).toBe(true)
    expect(isDefaultView(sprintView(query({})))).toBe(true)
    expect(isDefaultView(backlog({ layout: "board" }))).toBe(false)
    expect(isDefaultView(backlog({ grouping: "status" }))).toBe(false)
    expect(
      isDefaultView(
        backlog({ query: query({ sort: { key: "id", dir: "asc" } }) })
      )
    ).toBe(false)
    expect(isDefaultView(sprintView(query({ assignee: ["mine"] })))).toBe(false)
  })

  it("opens a backlog view with its layout, grouping and filters in the URL", () => {
    expect(
      viewTarget(
        settings({
          opens: "backlog",
          layout: "board",
          grouping: "epic",
          filter: { flagged: true },
          sort: { key: "priority", dir: "desc" }
        }),
        "client-bugs"
      )
    ).toMatchObject({
      page: "backlog",
      search: {
        view: "board",
        group: "epic",
        flagged: "true",
        sort: "priority",
        dir: "desc",
        savedView: "client-bugs"
      }
    })
  })
})
