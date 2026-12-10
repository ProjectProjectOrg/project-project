import { BlockIconGlyph } from "@pp/ui/editor/blocks/block-icon-glyph"
import { MoreHorizontal } from "@pp/ui/icons"
import { SidebarNote, SidebarRow, SidebarRowAction } from "@pp/ui/sidebar"

import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { WithViewActions } from "@/features/views/components/ViewActions"
import { viewLink } from "@/features/views/components/ViewLink"
import { ViewMenu } from "@/features/views/components/ViewMenu"
import type { SavedView } from "@/features/views/lib/savedViews"
import { m } from "@/paraglide/messages"

export function ViewRow({
  saved,
  active,
  highlight = false
}: Readonly<{ saved: SavedView; active: boolean; highlight?: boolean }>) {
  const { orgSlug, slug } = useProjectRoute()
  const { view } = saved
  return (
    <SidebarRow
      active={active}
      highlight={highlight}
      icon={<BlockIconGlyph icon={view.icon} color={view.color} />}
      label={view.name}
      action={
        <WithViewActions saved={saved}>
          {(actions) => (
            <ViewMenu
              saved={saved}
              actions={actions}
              trigger={
                <SidebarRowAction label={m.project_views_menu_aria()}>
                  <MoreHorizontal />
                </SidebarRowAction>
              }
            />
          )}
        </WithViewActions>
      }
      render={viewLink({ orgSlug, slug }, view.settings, saved.ref)}
    />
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
