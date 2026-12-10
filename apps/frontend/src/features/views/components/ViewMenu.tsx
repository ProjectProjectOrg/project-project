import type { ViewDefinition } from "@pp/shared"
import {
  DropdownMenu,
  DropdownMenuConfirmItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { Copy, Pencil, Trash2 } from "@pp/ui/icons"
import { useNavigate, useParams, useSearch } from "@tanstack/react-router"
import * as Exit from "effect/Exit"
import { useRef, useState, type ReactElement } from "react"

import { useProjectRoute } from "@/features/projects/hooks/useProject"
import type { ViewActions } from "@/features/views/components/ViewActions"
import {
  ViewComposer,
  type ComposerMode,
  type ViewDetails
} from "@/features/views/components/ViewComposer"
import type { SavedView } from "@/features/views/lib/savedViews"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

export const detailsOf = ({ name, icon, color, description }: ViewDefinition) =>
  ({ name, icon, color, description }) satisfies ViewDetails

export const copyOf = (view: ViewDefinition) =>
  ({
    ...detailsOf(view),
    name: m.project_views_copy_name({ name: view.name })
  }) satisfies ViewDetails

export function ViewMenu({
  saved,
  actions,
  trigger
}: Readonly<{
  saved: SavedView
  actions: ViewActions
  trigger: ReactElement
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const navigate = useNavigate()
  const openRef = useSearch({
    strict: false,
    select: (search) => search.savedView
  })
  const ticketId = useParams({ strict: false, select: (params) => params.id })
  const anchor = useRef<HTMLButtonElement>(null)
  const [composer, setComposer] = useState<ComposerMode | null>(null)
  const { view } = saved
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger ref={anchor} render={trigger} />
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
            onClick={() =>
              setComposer({
                kind: "create",
                settings: view.settings,
                initial: copyOf(view)
              })
            }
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
                  if (
                    Exit.isSuccess(exit) &&
                    openRef === saved.ref &&
                    ticketId === undefined
                  )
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
    </>
  )
}
