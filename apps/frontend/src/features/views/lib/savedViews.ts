import {
  DEFAULT_TICKET_SORT,
  type PersonalViewPin,
  SidebarPin,
  type BacklogGrouping,
  type SharedView,
  type TicketListQuery,
  type ViewDefinition,
  type ViewLayout,
  type ViewSettings
} from "@pp/shared"
import * as Equal from "effect/Equal"
import * as Struct from "effect/Struct"

import { DEFAULT_GROUPING } from "@/features/tickets/lib/backlogGrouping"
import { ticketSearchFromQuery } from "@/features/tickets/lib/ticketSearch"

export type SavedView =
  | Readonly<{ kind: "shared"; ref: SharedView["key"]; view: ViewDefinition }>
  | Readonly<{
      kind: "personal"
      ref: PersonalViewPin["ref"]
      view: ViewDefinition
    }>

export type LiveView =
  | Readonly<{
      opens: "backlog"
      layout: ViewLayout
      grouping: BacklogGrouping
      query: TicketListQuery
    }>
  | Readonly<{
      opens: "current-sprint"
      layout: ViewLayout
      query: TicketListQuery
    }>

export const savedViewOfPin = (pin: SidebarPin) =>
  SidebarPin.isAnyOf(["view"])(pin)
    ? ({ kind: "shared", ref: pin.ref, view: pin.view } satisfies SavedView)
    : SidebarPin.isAnyOf(["personalView"])(pin)
      ? ({
          kind: "personal",
          ref: pin.ref,
          view: pin.view
        } satisfies SavedView)
      : null

const definitionOf = (view: SharedView) =>
  Struct.omit(view, ["key", "orderKey"])

export const savedOfShared = (view: SharedView) =>
  ({
    kind: "shared",
    ref: view.key,
    view: definitionOf(view)
  }) satisfies SavedView

// A pinned shared view shows the project's views list, the list every edit
// predicts into, so a rename or delete shows in its pinned row at once. The
// pin's own copy stands in until that list has loaded.
export const withSharedViews = (
  pins: ReadonlyArray<SidebarPin>,
  shared: ReadonlyArray<SharedView> | null
) =>
  shared === null
    ? pins
    : pins.flatMap<SidebarPin>((pin) => {
        if (!SidebarPin.isAnyOf(["view"])(pin)) return [pin]
        const view = shared.find((each) => each.key === pin.ref)
        return view === undefined ? [] : [{ ...pin, view: definitionOf(view) }]
      })

export const findSavedView = (
  ref: string,
  shared: ReadonlyArray<SharedView>,
  pins: ReadonlyArray<SidebarPin>,
  projectSlug: string
) => {
  const sharedView = shared.find((view) => view.key === ref)
  if (sharedView !== undefined) return savedOfShared(sharedView)
  const pin = pins
    .filter(SidebarPin.isAnyOf(["personalView"]))
    .find((each) => each.projectSlug === projectSlug && each.ref === ref)
  return pin === undefined ? null : savedViewOfPin(pin)
}

export const pinOfSavedView = (saved: SavedView) =>
  ({
    _tag: saved.kind === "shared" ? "view" : "personalView",
    ref: saved.ref
  }) as const

export const settingsOf = (live: LiveView) => {
  const { sort, q } = live.query
  const filter = Struct.omit(live.query, ["sort", "q", "cursor"])
  return live.opens === "backlog"
    ? ({
        opens: "backlog",
        layout: live.layout,
        grouping: live.grouping,
        filter,
        sort,
        q
      } satisfies ViewSettings)
    : ({
        opens: "current-sprint",
        layout: live.layout,
        filter: Struct.omit(filter, ["groupId"]),
        sort,
        q
      } satisfies ViewSettings)
}

const queryOf = (settings: ViewSettings) =>
  ({
    ...settings.filter,
    sort: settings.sort,
    q: settings.q
  }) satisfies TicketListQuery

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

const compactSearch = (search: ReturnType<typeof ticketSearchFromQuery>) =>
  Object.fromEntries(
    Object.entries(search).flatMap(([key, value]) =>
      value === undefined ||
      value === "" ||
      (Array.isArray(value) && value.length === 0)
        ? []
        : [[key, Array.isArray(value) ? value.toSorted(compareText) : value]]
    )
  )

const canonical = (settings: ViewSettings) => {
  const query = queryOf(settings)
  return {
    opens: settings.opens,
    layout: settings.layout,
    grouping: settings.opens === "backlog" ? settings.grouping : null,
    search: compactSearch(
      ticketSearchFromQuery(
        settings.layout === "board" ? Struct.omit(query, ["status"]) : query
      )
    )
  }
}

export const sameSettings = (a: ViewSettings, b: ViewSettings) =>
  Equal.equals(canonical(a), canonical(b))

const defaultSettings = (live: LiveView) =>
  live.opens === "backlog"
    ? ({
        opens: "backlog",
        layout: "list",
        grouping: DEFAULT_GROUPING,
        filter: {},
        sort: DEFAULT_TICKET_SORT
      } satisfies ViewSettings)
    : ({
        opens: "current-sprint",
        layout: live.layout,
        filter: {},
        sort: DEFAULT_TICKET_SORT
      } satisfies ViewSettings)

export const isDefaultView = (live: LiveView) =>
  sameSettings(settingsOf(live), defaultSettings(live))

export const viewTarget = (settings: ViewSettings, savedView: string) => {
  const search = {
    ...ticketSearchFromQuery(queryOf(settings)),
    view: settings.layout,
    savedView
  }
  return settings.opens === "backlog"
    ? ({
        page: "backlog",
        search: { ...search, group: settings.grouping }
      } as const)
    : ({ page: "current-sprint", search } as const)
}
