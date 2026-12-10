import {
  withViewUpdate,
  type ReorderViewInput,
  type SharedView,
  type UpdateViewInput,
  type ViewDefinition,
  type ViewKey
} from "@pp/shared"
import * as Atom from "effect/reactivity/Atom"

import { Keys, projectScope } from "@/api/keys"
import { query } from "@/api/query"
import { viewMutation } from "@/api/viewMutation"

export type ViewsRequest = ReturnType<typeof viewsRequest>

export const viewsRequest = (orgSlug: string, slug: string) =>
  ({
    _view: "views",
    params: { orgSlug, slug }
  }) as const

const viewsQuery = (req: ViewsRequest) =>
  query("views", "list", {
    params: req.params,
    reactivityKeys: [
      Keys.projectViews(projectScope(req.params.orgSlug, req.params.slug))
    ]
  })

export const viewsFor = Atom.family((req: ViewsRequest) =>
  Atom.optimistic(viewsQuery(req))
)

const withView = (views: ReadonlyArray<SharedView>, view: SharedView) =>
  [...views.filter((each) => each.key !== view.key), view].toSorted((a, b) =>
    a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0
  )

const withoutView = (views: ReadonlyArray<SharedView>, key: ViewKey) =>
  views.filter((view) => view.key !== key)

export const createSharedView = Atom.family((req: ViewsRequest) =>
  viewMutation(viewsFor(req), {
    name: "createSharedView",
    predict: (views: ReadonlyArray<SharedView>, _input: ViewDefinition) =>
      views,
    call: (client, payload) =>
      client.views.create({ params: req.params, payload }),
    confirm: withView
  })
)

export type SharedViewKey = Readonly<{ req: ViewsRequest; key: ViewKey }>

export const updateSharedView = Atom.family(({ req, key }: SharedViewKey) =>
  viewMutation(viewsFor(req), {
    name: "updateSharedView",
    predict: (views: ReadonlyArray<SharedView>, input: UpdateViewInput) =>
      views.map((view) =>
        view.key === key ? withViewUpdate(view, input) : view
      ),
    call: (client, payload) =>
      client.views.update({ params: { ...req.params, key }, payload }),
    confirm: withView,
    publish: () => [Keys.pins(req.params.orgSlug)]
  })
)

export const removeSharedView = Atom.family(({ req, key }: SharedViewKey) =>
  viewMutation(viewsFor(req), {
    name: "removeSharedView",
    predict: (views: ReadonlyArray<SharedView>, _input: void) =>
      withoutView(views, key),
    call: (client) => client.views.remove({ params: { ...req.params, key } }),
    confirm: (views) => withoutView(views, key),
    publish: () => [Keys.pins(req.params.orgSlug)]
  })
)

export const reorderSharedView = Atom.family(({ req, key }: SharedViewKey) =>
  viewMutation(viewsFor(req), {
    name: "reorderSharedView",
    predict: (views: ReadonlyArray<SharedView>, input: ReorderViewInput) => {
      const view = views.find((each) => each.key === key)
      return view === undefined
        ? views
        : withView(views, { ...view, orderKey: input.orderKey })
    },
    call: (client, payload) =>
      client.views.reorder({ params: { ...req.params, key }, payload }),
    confirm: withView
  })
)
