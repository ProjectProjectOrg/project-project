import { useAtomSet, useAtomValue } from "@effect/atom-react"
import {
  PinTarget,
  SidebarPin,
  type SharedView,
  type UpdateViewInput,
  type ViewDefinition
} from "@pp/shared"
import { DropdownMenuItem } from "@pp/ui/dropdown-menu"
import { Pin, PinOff } from "@pp/ui/icons"
import type * as Exit from "effect/Exit"
import * as Result from "effect/reactivity/AsyncResult"
import type { ReactNode } from "react"

import {
  pinItem,
  pinsFor,
  pinsRequest,
  unpinItem,
  updatePersonalView
} from "@/features/pins/atoms/pins"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  removeSharedView,
  reorderSharedView,
  updateSharedView,
  viewsRequest
} from "@/features/views/atoms/views"
import type { SavedView } from "@/features/views/lib/savedViews"
import { useProjectActor } from "@/hooks/useActor"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

type SaveExit = Promise<Exit.Exit<unknown, unknown>>

export type ViewActions = Readonly<{
  canEdit: boolean
  canDelete: boolean
  failure: string | null
  update: (input: UpdateViewInput) => SaveExit
  remove: () => SaveExit
  pinItem: ReactNode
}>

type ActionsProps<S extends SavedView> = Readonly<{
  saved: S
  children: (actions: ViewActions) => ReactNode
}>

export function WithViewActions({ saved, children }: ActionsProps<SavedView>) {
  return saved.kind === "shared" ? (
    <SharedViewActions saved={saved}>{children}</SharedViewActions>
  ) : (
    <PersonalViewActions saved={saved}>{children}</PersonalViewActions>
  )
}

function SharedViewActions({
  saved,
  children
}: ActionsProps<Extract<SavedView, { kind: "shared" }>>) {
  const { orgSlug, slug } = useProjectRoute()
  const actor = useProjectActor()
  const key = { req: viewsRequest(orgSlug, slug), key: saved.ref }
  const update = useAtomSet(updateSharedView(key), { mode: "promiseExit" })
  const remove = useAtomSet(removeSharedView(key), { mode: "promiseExit" })
  const updated = useAtomValue(updateSharedView(key))
  const removed = useAtomValue(removeSharedView(key))
  const reordered = useAtomValue(reorderSharedView(key))
  return children({
    canEdit: actor.call("views", "update"),
    canDelete: actor.call("views", "remove"),
    failure:
      mutationErrorText(updated) ??
      mutationErrorText(removed) ??
      mutationErrorText(reordered),
    update,
    remove: () => remove(),
    pinItem: <SharedPinItem view={saved.view} viewKey={saved.ref} />
  })
}

function PersonalViewActions({
  saved,
  children
}: ActionsProps<Extract<SavedView, { kind: "personal" }>>) {
  const { orgSlug, slug } = useProjectRoute()
  const req = pinsRequest(orgSlug)
  const updateAtom = updatePersonalView({ req, slug, id: saved.ref })
  const removeAtom = unpinItem({
    req,
    slug,
    kind: "personalView",
    ref: saved.ref
  })
  const update = useAtomSet(updateAtom, { mode: "promiseExit" })
  const remove = useAtomSet(removeAtom, { mode: "promiseExit" })
  const updated = useAtomValue(updateAtom)
  const removed = useAtomValue(removeAtom)
  return children({
    canEdit: true,
    canDelete: true,
    failure: mutationErrorText(updated) ?? mutationErrorText(removed),
    update,
    remove: () => remove(),
    pinItem: null
  })
}

function SharedPinItem({
  view,
  viewKey
}: Readonly<{ view: ViewDefinition; viewKey: SharedView["key"] }>) {
  const { orgSlug, slug } = useProjectRoute()
  const req = pinsRequest(orgSlug)
  const pins = useAtomValue(pinsFor(req))
  const pin = useAtomSet(pinItem({ req, slug }))
  const unpin = useAtomSet(unpinItem({ req, slug, kind: "view", ref: viewKey }))
  const pinned =
    Result.isSuccess(pins) &&
    pins.value.some(
      (item) =>
        SidebarPin.isAnyOf(["view"])(item) &&
        item.projectSlug === slug &&
        item.ref === viewKey
    )
  return pinned ? (
    <DropdownMenuItem onClick={() => unpin()} className="cursor-pointer">
      <PinOff className="size-4" strokeWidth={1.75} />
      {m.project_views_menu_unpin()}
    </DropdownMenuItem>
  ) : (
    <DropdownMenuItem
      onClick={() =>
        pin({
          payload: PinTarget.cases.view.make({ ref: viewKey }),
          prediction: { view }
        })
      }
      className="cursor-pointer"
    >
      <Pin className="size-4" strokeWidth={1.75} />
      {m.project_views_menu_pin()}
    </DropdownMenuItem>
  )
}
