import { useAtomSet, useAtomValue } from "@effect/atom-react"
import { PinTarget, SidebarPin, type DocId } from "@pp/shared"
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
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

export function DocPinButton({
  id,
  title
}: Readonly<{ id: DocId; title: string }>) {
  const { orgSlug, slug } = useProjectRoute()
  const req = pinsRequest(orgSlug)
  const pins = useAtomValue(pinsFor(req))
  const pinAtom = pinItem({ req, slug })
  const unpinAtom = unpinItem({ req, slug, kind: "doc", ref: id })
  const pin = useAtomSet(pinAtom)
  const unpin = useAtomSet(unpinAtom)
  const pinState = useAtomValue(pinAtom)
  const unpinState = useAtomValue(unpinAtom)
  const failure = mutationErrorText(pinState) ?? mutationErrorText(unpinState)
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
    <div className="flex flex-col items-end gap-1">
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
                prediction: { doc: { title } }
              })
        }
      >
        {pinned ? <PinOff /> : <Pin />}
      </Button>
      {failure && (
        <p role="alert" className="text-body text-destructive">
          {failure}
        </p>
      )}
    </div>
  )
}
