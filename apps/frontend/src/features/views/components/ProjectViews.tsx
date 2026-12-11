import {
  RegistryContext,
  useAtomRefresh,
  useAtomValue
} from "@effect/atom-react"
import { ViewOrderKey, type SharedView } from "@pp/shared"
import { SidebarNote, SidebarRowGroup, SidebarSection } from "@pp/ui/sidebar"
import * as Schema from "effect/Schema"
import { useContext } from "react"

import { fireMutation } from "@/api/viewMutation"
import { AsyncView } from "@/components/shell/AsyncView"
import { ReadFailure } from "@/components/shell/ReadFailure"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  createSharedView,
  reorderSharedView,
  viewsFor,
  viewsRequest,
  type ViewsRequest
} from "@/features/views/atoms/views"
import { ViewFailureNote, ViewRow } from "@/features/views/components/ViewRow"
import { savedOfShared } from "@/features/views/lib/savedViews"
import { useProjectActor } from "@/hooks/useActor"
import { mutationErrorText } from "@/lib/mutationError"
import { movedItem } from "@/lib/orderKey"
import { m } from "@/paraglide/messages"

const decodeOrderKey = Schema.decodeSync(ViewOrderKey)
const keyOf = (view: SharedView) => view.key

export function ProjectViews({
  activeKey
}: Readonly<{ activeKey: SharedView["key"] | null }>) {
  const { orgSlug, slug } = useProjectRoute()
  const req = viewsRequest(orgSlug, slug)
  const result = useAtomValue(viewsFor(req))
  const refresh = useAtomRefresh(viewsFor(req))
  return (
    <AsyncView
      result={result}
      onInitial={() => null}
      onFailure={(failure) => (
        <SidebarSection label={m.chrome_sidebar_views()}>
          <ReadFailure failure={failure} onRetry={refresh} className="px-2.5" />
        </SidebarSection>
      )}
      onSuccess={({ value }) => (
        <ViewList req={req} views={value} activeKey={activeKey} />
      )}
    />
  )
}

function ViewList({
  req,
  views,
  activeKey
}: Readonly<{
  req: ViewsRequest
  views: ReadonlyArray<SharedView>
  activeKey: SharedView["key"] | null
}>) {
  const registry = useContext(RegistryContext)
  const canReorder = useProjectActor().call("views", "reorder")
  const createFailure = mutationErrorText(useAtomValue(createSharedView(req)))
  if (views.length === 0 && createFailure === null) return null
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
            saved={savedOfShared(view)}
            active={view.key === activeKey}
          />
        ))}
      </SidebarRowGroup>
      {views.map((view) => (
        <ViewFailureNote key={view.key} saved={savedOfShared(view)} />
      ))}
      {createFailure !== null && (
        <SidebarNote tone="error">{createFailure}</SidebarNote>
      )}
    </SidebarSection>
  )
}
