import { Button } from "@pp/ui/button"
import { BlockIconGlyph } from "@pp/ui/editor/blocks/block-icon-glyph"
import { MoreHorizontal, RotateCcw } from "@pp/ui/icons"

import { FailureMarker } from "@/features/tickets/components/ticket-list/UpdateFailureMarker"
import {
  WithViewActions,
  type ViewActions
} from "@/features/views/components/ViewActions"
import { ViewMenu } from "@/features/views/components/ViewMenu"
import { useOpenView } from "@/features/views/hooks/useOpenView"
import type { SavedView } from "@/features/views/lib/savedViews"
import { m } from "@/paraglide/messages"

type HeaderProps = Readonly<{
  saved: SavedView
  dirty: boolean
}>

export function SavedViewHeader(props: HeaderProps) {
  return (
    <WithViewActions saved={props.saved}>
      {(actions) => <ViewHeader {...props} actions={actions} />}
    </WithViewActions>
  )
}

function ViewHeader({
  saved,
  dirty,
  actions
}: HeaderProps & Readonly<{ actions: ViewActions }>) {
  const openView = useOpenView()
  const { view } = saved
  return (
    <div className="flex min-h-9 items-center gap-2 px-1">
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
      <FailureMarker message={actions.failure} />
      {dirty && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="shrink-0"
          onClick={() => void openView(view.settings, saved.ref)}
        >
          <RotateCcw className="size-4" strokeWidth={1.75} />
          {m.project_views_reset()}
        </Button>
      )}
      <ViewMenu
        saved={saved}
        actions={actions}
        trigger={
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
    </div>
  )
}
