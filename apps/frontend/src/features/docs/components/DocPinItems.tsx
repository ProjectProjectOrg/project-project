import { useAtomSet, useAtomValue } from "@effect/atom-react"
import type { DocId, PinnedDoc } from "@pp/shared"
import { DropdownMenuItem } from "@pp/ui/dropdown-menu"
import { Pin, PinOff, Users } from "@pp/ui/icons"
import * as Result from "effect/reactivity/AsyncResult"

import {
  orgDocsFor,
  orgDocsRequest,
  pinOrgDoc
} from "@/features/docs/atoms/docs"
import {
  pinDocToSidebar,
  pinsFor,
  pinsRequest,
  unpinDocFromSidebar
} from "@/features/pins/atoms/pins"
import { docPins } from "@/features/pins/lib/pins"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

export function DocPinItems({
  orgSlug,
  id,
  title,
  space
}: PinnedDoc & Readonly<{ orgSlug: string; id: DocId }>) {
  const req = orgDocsRequest(orgSlug)
  const pinsReq = pinsRequest(orgSlug)
  const docs = useAtomValue(orgDocsFor(req))
  const pins = useAtomValue(pinsFor(pinsReq))
  const pinForEveryone = useAtomSet(pinOrgDoc({ req, id }))
  const pin = useAtomSet(pinDocToSidebar({ req: pinsReq, id }))
  const unpin = useAtomSet(unpinDocFromSidebar({ req: pinsReq, id }))
  const doc = Result.isSuccess(docs)
    ? docs.value.docs.find((each) => each.id === id)
    : undefined
  const mine =
    Result.isSuccess(pins) &&
    docPins(pins.value).some((each) => each.ref === id)
  return (
    <>
      {doc?.canWrite === true && space.kind !== "personal" ? (
        <DropdownMenuItem
          onClick={() => pinForEveryone({ pinned: !doc.pinned })}
        >
          {doc.pinned ? <PinOff /> : <Users />}
          {doc.pinned
            ? m.project_docs_unpin_everyone()
            : m.project_docs_pin_everyone()}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem
        onClick={() => (mine ? unpin() : pin({ title, space }))}
      >
        {mine ? <PinOff /> : <Pin />}
        {mine ? m.project_docs_unpin_mine() : m.project_docs_pin_mine()}
      </DropdownMenuItem>
    </>
  )
}

// Why the last pin or unpin of this doc failed, if it did, for the page to
// show: the menu that started it is already closed.
export function useDocPinFailure(orgSlug: string, id: DocId) {
  const pins = pinsRequest(orgSlug)
  const team = useAtomValue(pinOrgDoc({ req: orgDocsRequest(orgSlug), id }))
  const pin = useAtomValue(pinDocToSidebar({ req: pins, id }))
  const unpin = useAtomValue(unpinDocFromSidebar({ req: pins, id }))
  return (
    mutationErrorText(team) ??
    mutationErrorText(pin) ??
    mutationErrorText(unpin)
  )
}
