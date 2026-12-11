import { RegistryContext } from "@effect/atom-react"
import type { ViewSettings } from "@pp/shared"
import { use } from "react"

import { useOpenCommandMenu } from "@/features/command-menu/hooks/useOpenCommandMenu"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  saveViewRequest,
  type SaveViewRequest
} from "@/features/views/atoms/saveViewRequest"

export function useOpenSaveView() {
  const registry = use(RegistryContext)
  const { orgSlug, slug } = useProjectRoute()
  const openCommandMenu = useOpenCommandMenu(orgSlug)
  return (
    settings: ViewSettings,
    initial: SaveViewRequest["initial"],
    scope: SaveViewRequest["scope"]
  ) => {
    registry.set(saveViewRequest, { orgSlug, slug, settings, initial, scope })
    openCommandMenu("saveView")
  }
}
