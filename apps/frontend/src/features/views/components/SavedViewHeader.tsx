import type { ViewSettings } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { BlockIconGlyph } from "@pp/ui/editor/blocks/block-icon-glyph"
import { Bookmark, MoreHorizontal, RotateCcw } from "@pp/ui/icons"
import { useRef, useState } from "react"

import { FailureMarker } from "@/features/tickets/components/ticket-list/UpdateFailureMarker"
import {
  WithViewActions,
  type ViewActions
} from "@/features/views/components/ViewActions"
import {
  blankViewDetails,
  ViewComposer
} from "@/features/views/components/ViewComposer"
import { copyOf, ViewMenu } from "@/features/views/components/ViewMenu"
import { useOpenView } from "@/features/views/hooks/useOpenView"
import type { SavedView } from "@/features/views/lib/savedViews"
import { m } from "@/paraglide/messages"

type HeaderProps = Readonly<{
  saved: SavedView
  settings: ViewSettings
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
  settings,
  dirty,
  actions
}: HeaderProps & Readonly<{ actions: ViewActions }>) {
  const openView = useOpenView()
  const anchor = useRef<HTMLDivElement>(null)
  const [savingAsNew, setSavingAsNew] = useState(false)
  const { view } = saved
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
      <FailureMarker message={actions.failure} />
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
            onClick={() => setSavingAsNew(true)}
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
      <ViewComposer
        mode={{ kind: "create", settings, initial: copyOf(view) }}
        open={savingAsNew}
        onOpenChange={setSavingAsNew}
        anchor={anchor}
      />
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
