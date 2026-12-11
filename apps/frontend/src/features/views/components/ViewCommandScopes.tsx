import { useAtomValue } from "@effect/atom-react"
import type { ViewSettings } from "@pp/shared"
import { Bookmark } from "@pp/ui/icons"
import * as Result from "effect/reactivity/AsyncResult"
import * as Struct from "effect/Struct"
import { useMemo } from "react"

import { useCommandScope } from "@/features/command-menu/hooks/useCommandScope"
import { Command } from "@/features/command-menu/lib/commands"
import { pinsFor, pinsRequest } from "@/features/pins/atoms/pins"
import { pinsIn } from "@/features/pins/lib/pins"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { saveViewRequest } from "@/features/views/atoms/saveViewRequest"
import { viewsFor, viewsRequest } from "@/features/views/atoms/views"
import { blankViewDetails } from "@/features/views/components/ViewComposer"
import { useOpenView } from "@/features/views/hooks/useOpenView"
import { savedViewOfPin, type SavedView } from "@/features/views/lib/savedViews"
import { useStableValue } from "@/hooks/useStableValue"
import { m } from "@/paraglide/messages"

export function OpenViewCommandScope() {
  const { orgSlug, slug } = useProjectRoute()
  const openView = useOpenView()
  const shared = useAtomValue(viewsFor(viewsRequest(orgSlug, slug)))
  const pins = useAtomValue(pinsFor(pinsRequest(orgSlug)))
  const sharedViews = Result.isSuccess(shared) ? shared.value : null
  const pinList = Result.isSuccess(pins) ? pins.value : null
  const scope = useMemo(() => {
    const views: ReadonlyArray<SavedView> = [
      ...(sharedViews ?? []).map(
        (view) =>
          ({
            kind: "shared",
            ref: view.key,
            view: Struct.omit(view, ["key", "orderKey"])
          }) satisfies SavedView
      ),
      ...pinsIn(pinList ?? [], slug).flatMap((pin) => {
        const saved = savedViewOfPin(pin)
        return saved?.kind === "personal" ? [saved] : []
      })
    ]
    return {
      commands: views.map((saved) =>
        Command.run({
          id: `view.open.${saved.kind}.${saved.ref}`,
          group: "navigation",
          listed: "search",
          parent: () => [m.project_views_command_open_parent()],
          label: () => saved.view.name,
          icon: Bookmark,
          run: (_context, env) => {
            void openView(saved.view.settings, saved.ref)
            env.close()
          }
        })
      )
    }
  }, [sharedViews, pinList, slug, openView])
  useCommandScope(scope)
  return null
}

export function SaveViewCommandScope({
  settings
}: Readonly<{ settings: ViewSettings }>) {
  const { orgSlug, slug } = useProjectRoute()
  const stable = useStableValue(settings)
  const scope = useMemo(
    () => ({
      commands: [
        Command.run({
          id: "view.save",
          group: "view",
          label: m.project_views_command_save,
          icon: Bookmark,
          keywords: ["saved view", "bookmark", "remember filters"],
          run: (_context, env) => {
            env.registry.set(saveViewRequest, {
              orgSlug,
              slug,
              settings: stable,
              initial: blankViewDetails,
              scope: "shared"
            })
            env.open("saveView")
          }
        })
      ]
    }),
    [orgSlug, slug, stable]
  )
  useCommandScope(scope)
  return null
}
