import { useAtomSet, useAtomValue } from "@effect/atom-react"
import {
  PinTarget,
  SidebarPin,
  type SharedView,
  type UpdateViewInput,
  type ViewDefinition,
  type ViewSettings
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import {
  DropdownMenu,
  DropdownMenuConfirmItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { BlockIconGlyph } from "@pp/ui/editor/blocks/block-icon-glyph"
import {
  Bookmark,
  Copy,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  Trash2
} from "@pp/ui/icons"
import { useNavigate } from "@tanstack/react-router"
import * as Exit from "effect/Exit"
import * as Result from "effect/reactivity/AsyncResult"
import { useRef, useState, type ReactNode } from "react"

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
  updateSharedView,
  viewsRequest
} from "@/features/views/atoms/views"
import {
  blankViewDetails,
  ViewComposer,
  type ComposerMode,
  type ViewDetails
} from "@/features/views/components/ViewComposer"
import { useOpenView } from "@/features/views/hooks/useOpenView"
import type { SavedView } from "@/features/views/lib/savedViews"
import { useProjectActor } from "@/hooks/useActor"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

type SaveExit = Promise<Exit.Exit<unknown, unknown>>

type ViewActions = Readonly<{
  canEdit: boolean
  canDelete: boolean
  update: (input: UpdateViewInput) => SaveExit
  remove: () => SaveExit
  pinItem: ReactNode
}>

type HeaderProps<S extends SavedView = SavedView> = Readonly<{
  saved: S
  settings: ViewSettings
  dirty: boolean
}>

const detailsOf = ({ name, icon, color, description }: ViewDefinition) =>
  ({ name, icon, color, description }) satisfies ViewDetails

export function SavedViewHeader({ saved, ...props }: HeaderProps) {
  return saved.kind === "shared" ? (
    <SharedViewHeader saved={saved} {...props} />
  ) : (
    <PersonalViewHeader saved={saved} {...props} />
  )
}

function SharedViewHeader(
  props: HeaderProps<Extract<SavedView, { kind: "shared" }>>
) {
  const { orgSlug, slug } = useProjectRoute()
  const actor = useProjectActor()
  const viewKey = props.saved.ref
  const key = { req: viewsRequest(orgSlug, slug), key: viewKey }
  const update = useAtomSet(updateSharedView(key), { mode: "promiseExit" })
  const remove = useAtomSet(removeSharedView(key), { mode: "promiseExit" })
  return (
    <ViewHeader
      {...props}
      actions={{
        canEdit: actor.call("views", "update"),
        canDelete: actor.call("views", "remove"),
        update,
        remove: () => remove(),
        pinItem: <SharedPinItem view={props.saved.view} viewKey={viewKey} />
      }}
    />
  )
}

function PersonalViewHeader(
  props: HeaderProps<Extract<SavedView, { kind: "personal" }>>
) {
  const { orgSlug, slug } = useProjectRoute()
  const id = props.saved.ref
  const req = pinsRequest(orgSlug)
  const update = useAtomSet(updatePersonalView({ req, slug, id }), {
    mode: "promiseExit"
  })
  const remove = useAtomSet(
    unpinItem({ req, slug, kind: "personalView", ref: id }),
    { mode: "promiseExit" }
  )
  return (
    <ViewHeader
      {...props}
      actions={{
        canEdit: true,
        canDelete: true,
        update,
        remove: () => remove(),
        pinItem: null
      }}
    />
  )
}

function SharedPinItem({
  view,
  viewKey
}: Readonly<{
  view: ViewDefinition
  viewKey: SharedView["key"]
}>) {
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

function ViewHeader({
  saved,
  settings,
  dirty,
  actions
}: HeaderProps & Readonly<{ actions: ViewActions }>) {
  const { orgSlug, slug } = useProjectRoute()
  const navigate = useNavigate()
  const openView = useOpenView()
  const anchor = useRef<HTMLDivElement>(null)
  const [composer, setComposer] = useState<ComposerMode | null>(null)
  const { view } = saved
  const duplicate = (from: ViewSettings) =>
    setComposer({
      kind: "create",
      settings: from,
      initial: {
        ...detailsOf(view),
        name: m.project_views_copy_name({ name: view.name })
      }
    })

  return (
    <div ref={anchor} className="flex min-h-9 items-center gap-2 px-1">
      <BlockIconGlyph
        icon={view.icon}
        color={view.color}
        className="size-4 shrink-0"
      />
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <h2 className="truncate text-body font-semibold">{view.name}</h2>
        {view.description !== "" && (
          <p className="truncate text-caption text-muted-foreground">
            {view.description}
          </p>
        )}
      </div>
      {dirty && (
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void openView(view.settings, saved.ref)}
          >
            <RotateCcw className="size-4" strokeWidth={1.75} />
            {m.project_views_reset()}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => duplicate(settings)}
          >
            {m.project_views_save_as_new()}
          </Button>
          {actions.canEdit && (
            <Button
              type="button"
              size="sm"
              onClick={() => void actions.update({ settings })}
            >
              {m.project_views_save_changes()}
            </Button>
          )}
        </div>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="square-7"
              aria-label={m.project_views_menu_aria()}
            >
              <MoreHorizontal className="size-4" strokeWidth={1.75} />
            </Button>
          }
        />
        <DropdownMenuContent align="end" sideOffset={6} className="w-52">
          {actions.canEdit && (
            <DropdownMenuItem
              onClick={() =>
                setComposer({
                  kind: "edit",
                  initial: detailsOf(view),
                  save: actions.update
                })
              }
              className="cursor-pointer"
            >
              <Pencil className="size-4" strokeWidth={1.75} />
              {m.project_views_menu_edit()}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => duplicate(view.settings)}
            className="cursor-pointer"
          >
            <Copy className="size-4" strokeWidth={1.75} />
            {m.project_views_menu_duplicate()}
          </DropdownMenuItem>
          {actions.pinItem}
          {actions.canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuConfirmItem
                icon={<Trash2 className="size-4" strokeWidth={1.75} />}
                label={m.project_views_menu_delete()}
                confirmLabel={m.project_views_delete_confirm()}
                busyLabel={m.common_deleting_button()}
                describeError={describeCause}
                onConfirm={async () => {
                  const exit = await actions.remove()
                  if (Exit.isSuccess(exit))
                    void navigate({
                      to: "/orgs/$orgSlug/projects/$slug/backlog",
                      params: { orgSlug, slug }
                    })
                  return exit
                }}
              />
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {composer !== null && (
        <ViewComposer
          mode={composer}
          open
          onOpenChange={(open) => {
            if (!open) setComposer(null)
          }}
          anchor={anchor}
        />
      )}
    </div>
  )
}

export function SaveViewButton({
  settings
}: Readonly<{ settings: ViewSettings }>) {
  const [open, setOpen] = useState(false)
  return (
    <ViewComposer
      mode={{ kind: "create", settings, initial: blankViewDetails }}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button type="button" variant="ghost" size="sm">
          <Bookmark className="size-4" strokeWidth={1.75} />
          {m.project_views_save_button()}
        </Button>
      }
    />
  )
}
