import { RegistryContext, useAtomValue } from "@effect/atom-react"
import { ViewOrderKey, type SharedView } from "@pp/shared"
import { SidebarRowGroup, SidebarSection } from "@pp/ui/sidebar"
import * as Result from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import * as Struct from "effect/Struct"
import { useContext } from "react"

import { fireMutation } from "@/api/viewMutation"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  reorderSharedView,
  viewsFor,
  viewsRequest
} from "@/features/views/atoms/views"
import { ViewRow } from "@/features/views/components/ViewRow"
import { useProjectActor } from "@/hooks/useActor"
import { movedItem } from "@/lib/orderKey"
import { m } from "@/paraglide/messages"

const decodeOrderKey = Schema.decodeSync(ViewOrderKey)
const keyOf = (view: SharedView) => view.key

export function ProjectViews({
  activeKey
}: Readonly<{ activeKey: SharedView["key"] | null }>) {
  const { orgSlug, slug } = useProjectRoute()
  const registry = useContext(RegistryContext)
  const canReorder = useProjectActor().call("views", "reorder")
  const req = viewsRequest(orgSlug, slug)
  const result = useAtomValue(viewsFor(req))
  const views = Result.isSuccess(result) ? result.value : []
  if (views.length === 0) return null
  const reorder = (order: ReadonlyArray<string>) => {
    const move = movedItem(views, keyOf, order)
    if (move === null) return
    void fireMutation(
      registry,
      reorderSharedView({ req, key: move.item.key }),
      { orderKey: decodeOrderKey(move.orderKey) }
    )
  }
  return (
    <SidebarSection label={m.chrome_sidebar_views()}>
      <SidebarRowGroup onReorder={canReorder ? reorder : undefined}>
        {views.map((view) => (
          <ViewRow
            key={view.key}
            saved={{
              kind: "shared",
              ref: view.key,
              view: Struct.omit(view, ["key", "orderKey"])
            }}
            active={view.key === activeKey}
          />
        ))}
      </SidebarRowGroup>
    </SidebarSection>
  )
}
