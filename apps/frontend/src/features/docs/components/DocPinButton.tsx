import { useAtomSet, useAtomValue } from "@effect/atom-react"
import { PinTarget, SidebarPin, type DocId, type DocPath } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Pin, PinOff } from "@pp/ui/icons"
import * as Result from "effect/reactivity/AsyncResult"

import {
  pinItem,
  pinsFor,
  pinsRequest,
  unpinItem
} from "@/features/pins/atoms/pins"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { m } from "@/paraglide/messages"

export function DocPinButton({
  id,
  path
}: Readonly<{ id: DocId; path: DocPath }>) {
  const { orgSlug, slug } = useProjectRoute()
  const req = pinsRequest(orgSlug)
  const pins = useAtomValue(pinsFor(req))
  const pin = useAtomSet(pinItem({ req, slug }))
  const unpin = useAtomSet(unpinItem({ req, slug, kind: "doc", ref: id }))
  const pinned =
    Result.isSuccess(pins) &&
    pins.value.some(
      (item) =>
        SidebarPin.isAnyOf(["doc"])(item) &&
        item.projectSlug === slug &&
        item.ref === id
    )
  const label = pinned ? m.chrome_sidebar_unpin() : m.chrome_sidebar_pin()
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-pressed={pinned}
      onClick={() =>
        pinned
          ? unpin()
          : pin({
              payload: PinTarget.cases.doc.make({ ref: id }),
              prediction: { doc: { path } }
            })
      }
    >
      {pinned ? <PinOff /> : <Pin />}
    </Button>
  )
}
