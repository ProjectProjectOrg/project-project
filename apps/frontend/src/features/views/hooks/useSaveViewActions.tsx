import { RegistryContext } from "@effect/atom-react"
import type { ViewSettings } from "@pp/shared"
import { Bookmark, Check, Copy } from "@pp/ui/icons"
import { use, useState, type RefObject } from "react"

import { fireMutation } from "@/api/viewMutation"
import { pinsRequest, updatePersonalView } from "@/features/pins/atoms/pins"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import type { ToolbarSaveAction } from "@/features/tickets/components/ticket-list/toolbar/context"
import { updateSharedView, viewsRequest } from "@/features/views/atoms/views"
import {
  blankViewDetails,
  ViewComposer,
  type ViewDetails
} from "@/features/views/components/ViewComposer"
import { copyOf } from "@/features/views/components/ViewMenu"
import type { SavedViewState } from "@/features/views/hooks/useSavedViewState"
import type { SavedView } from "@/features/views/lib/savedViews"
import { useProjectActor } from "@/hooks/useActor"
import { m } from "@/paraglide/messages"

// The Filters menu and View options popover offer these, so saving sits
// where the list was changed.
export function useSaveViewActions(
  state: SavedViewState,
  anchor: RefObject<HTMLElement | null>
) {
  const [composing, setComposing] = useState<ViewDetails | null>(null)
  const update = useUpdateSettings(state.saved)
  const { saved, settings } = state

  const actions: ReadonlyArray<ToolbarSaveAction> =
    settings === null
      ? []
      : saved === null
        ? state.savable
          ? [
              {
                label: m.project_views_save_button(),
                icon: Bookmark,
                run: () => setComposing(blankViewDetails)
              }
            ]
          : []
        : state.dirty
          ? [
              {
                label: m.project_views_save_as_new(),
                icon: Copy,
                run: () => setComposing(copyOf(saved.view))
              },
              ...(update === null
                ? []
                : [
                    {
                      label: m.project_views_save_changes(),
                      icon: Check,
                      run: () => update(settings)
                    }
                  ])
            ]
          : []

  const composer = settings !== null && (
    <ViewComposer
      mode={{
        kind: "create",
        settings,
        initial: composing ?? blankViewDetails
      }}
      open={composing !== null}
      onOpenChange={(open) => {
        if (!open) setComposing(null)
      }}
      anchor={anchor}
    />
  )

  return { actions, composer }
}

function useUpdateSettings(saved: SavedView | null) {
  const registry = use(RegistryContext)
  const actor = useProjectActor()
  const { orgSlug, slug } = useProjectRoute()
  if (saved === null) return null
  if (saved.kind === "personal")
    return (settings: ViewSettings) =>
      void fireMutation(
        registry,
        updatePersonalView({ req: pinsRequest(orgSlug), slug, id: saved.ref }),
        { settings }
      )
  return actor.call("views", "update")
    ? (settings: ViewSettings) =>
        void fireMutation(
          registry,
          updateSharedView({
            req: viewsRequest(orgSlug, slug),
            key: saved.ref
          }),
          { settings }
        )
    : null
}
