import type { ViewDefinition } from "@pp/shared"
import {
  DropdownMenuConfirmItem,
  DropdownMenuItem,
  DropdownMenuSeparator
} from "@pp/ui/dropdown-menu"
import { Copy, Pencil, Trash2 } from "@pp/ui/icons"
import { useNavigate, useParams, useSearch } from "@tanstack/react-router"

import { useProjectRoute } from "@/features/projects/hooks/useProject"
import type { ViewActions } from "@/features/views/components/ViewActions"
import type { ViewDetails } from "@/features/views/components/ViewComposer"
import { useOpenSaveView } from "@/features/views/hooks/useOpenSaveView"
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

export function ViewMenuItems({
  saved,
  actions,
  onEdit
}: Readonly<{
  saved: SavedView
  actions: ViewActions
  onEdit: () => void
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const navigate = useNavigate()
  const openRef = useSearch({
    strict: false,
    select: (search) => search.savedView
  })
  const ticketId = useParams({ strict: false, select: (params) => params.id })
  const openSaveView = useOpenSaveView()
  const { view } = saved
  return (
    <>
      {actions.canEdit && (
        <DropdownMenuItem onClick={onEdit} className="cursor-pointer">
          <Pencil className="size-4" strokeWidth={1.75} />
          {m.project_views_menu_edit()}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        onClick={() => openSaveView(view.settings, copyOf(view), saved.kind)}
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
            onConfirm={() => {
              // The view goes at once, so its list does too.
              if (openRef === saved.ref && ticketId === undefined)
                void navigate({
                  to: "/orgs/$orgSlug/projects/$slug/backlog",
                  params: { orgSlug, slug }
                })
              return actions.remove()
            }}
          />
        </>
      )}
    </>
  )
}
