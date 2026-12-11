import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger
} from "@pp/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { MoreHorizontal } from "@pp/ui/icons"
import { SidebarNote, SidebarRow, SidebarRowAction } from "@pp/ui/sidebar"
import { useRef, useState } from "react"

import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  WithViewActions,
  type ViewActions
} from "@/features/views/components/ViewActions"
import { ViewEditor } from "@/features/views/components/ViewComposer"
import { ViewIcon } from "@/features/views/components/ViewIcon"
import { viewLink } from "@/features/views/components/ViewLink"
import { detailsOf, ViewMenuItems } from "@/features/views/components/ViewMenu"
import type { SavedView } from "@/features/views/lib/savedViews"
import { m } from "@/paraglide/messages"

type RowProps = Readonly<{
  saved: SavedView
  active: boolean
  highlight?: boolean
}>

export function ViewRow(props: RowProps) {
  return (
    <WithViewActions saved={props.saved}>
      {(actions) => <ViewRowWithMenus {...props} actions={actions} />}
    </WithViewActions>
  )
}

function ViewRowWithMenus({
  saved,
  active,
  highlight = false,
  actions
}: RowProps & Readonly<{ actions: ViewActions }>) {
  const { orgSlug, slug } = useProjectRoute()
  const anchor = useRef<HTMLButtonElement>(null)
  const [editing, setEditing] = useState(false)
  const { view } = saved
  const items = (
    <ViewMenuItems
      saved={saved}
      actions={actions}
      onEdit={() => setEditing(true)}
    />
  )
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <SidebarRow
              active={active}
              highlight={highlight}
              icon={
                <ViewIcon
                  icon={view.icon}
                  color={view.color}
                  layout={view.settings.layout}
                />
              }
              label={view.name}
              action={
                <DropdownMenu>
                  <DropdownMenuTrigger
                    ref={anchor}
                    render={
                      <SidebarRowAction label={m.project_views_menu_aria()}>
                        <MoreHorizontal />
                      </SidebarRowAction>
                    }
                  />
                  <DropdownMenuContent
                    align="end"
                    sideOffset={6}
                    className="w-52"
                  >
                    {items}
                  </DropdownMenuContent>
                </DropdownMenu>
              }
              render={viewLink({ orgSlug, slug }, view.settings, saved.ref)}
            />
          }
        />
        <ContextMenuContent className="w-52">{items}</ContextMenuContent>
      </ContextMenu>
      {editing && (
        <ViewEditor
          initial={detailsOf(view)}
          layout={view.settings.layout}
          save={(details) => void actions.update(details)}
          onClose={() => setEditing(false)}
          anchor={anchor}
        />
      )}
    </>
  )
}

// Under the section: a save or delete that failed after its menu closed.
export function ViewFailureNote({ saved }: Readonly<{ saved: SavedView }>) {
  return (
    <WithViewActions saved={saved}>
      {({ failure }) =>
        failure === null ? null : (
          <SidebarNote tone="error">
            {m.project_views_failure({ name: saved.view.name, error: failure })}
          </SidebarNote>
        )
      }
    </WithViewActions>
  )
}
