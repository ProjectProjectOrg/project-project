import { useAtomSet, useAtomValue } from "@effect/atom-react"
import { ProjectPolicy } from "@pp/access/policies"
import { PinTarget, SidebarPin, type DocId } from "@pp/shared"
import { DropdownMenuItem } from "@pp/ui/dropdown-menu"
import { Pin, PinOff, Users } from "@pp/ui/icons"
import * as Result from "effect/reactivity/AsyncResult"

import { docsFor, pinDoc, type DocsRequest } from "@/features/docs/atoms/docs"
import {
  pinItem,
  pinsFor,
  pinsRequest,
  unpinItem
} from "@/features/pins/atoms/pins"
import { useProjectActor } from "@/hooks/useActor"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

export function DocPinItems({
  req,
  id,
  title
}: Readonly<{
  req: DocsRequest
  id: DocId
  title: string
}>) {
  const docs = useAtomValue(docsFor(req))
  const pinnedForEveryone =
    Result.isSuccess(docs) &&
    docs.value.docs.some((doc) => doc.id === id && doc.pinned)
  const canWrite = ProjectPolicy.canWriteDocs(useProjectActor())
  const pinForEveryone = useAtomSet(pinDoc({ req, id }))
  const mine = usePersonalDocPin(req, id, title)
  return (
    <>
      {canWrite ? (
        <DropdownMenuItem
          onClick={() => pinForEveryone({ pinned: !pinnedForEveryone })}
        >
          {pinnedForEveryone ? <PinOff /> : <Users />}
          {pinnedForEveryone
            ? m.project_docs_unpin_everyone()
            : m.project_docs_pin_everyone()}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onClick={mine.toggle}>
        {mine.pinned ? <PinOff /> : <Pin />}
        {mine.pinned ? m.project_docs_unpin_mine() : m.project_docs_pin_mine()}
      </DropdownMenuItem>
    </>
  )
}

// Why the last pin or unpin of this doc failed, if it did, for the page to
// show: the menu that started it is already closed.
export function useDocPinFailure(req: DocsRequest, id: DocId) {
  const { orgSlug, slug } = req.params
  const pins = pinsRequest(orgSlug)
  const team = useAtomValue(pinDoc({ req, id }))
  const pin = useAtomValue(pinItem({ req: pins, slug }))
  const unpin = useAtomValue(
    unpinItem({ req: pins, slug, kind: "doc", ref: id })
  )
  return (
    mutationErrorText(team) ??
    mutationErrorText(pin) ??
    mutationErrorText(unpin)
  )
}

function usePersonalDocPin(req: DocsRequest, id: DocId, title: string) {
  const { orgSlug, slug } = req.params
  const pins = pinsRequest(orgSlug)
  const result = useAtomValue(pinsFor(pins))
  const pin = useAtomSet(pinItem({ req: pins, slug }))
  const unpin = useAtomSet(unpinItem({ req: pins, slug, kind: "doc", ref: id }))
  const pinned =
    Result.isSuccess(result) &&
    result.value.some(
      (item) =>
        SidebarPin.isAnyOf(["doc"])(item) &&
        item.projectSlug === slug &&
        item.ref === id
    )
  return {
    pinned,
    toggle: () =>
      pinned
        ? unpin()
        : pin({
            payload: PinTarget.cases.doc.make({ ref: id }),
            prediction: { doc: { title } }
          })
  }
}
