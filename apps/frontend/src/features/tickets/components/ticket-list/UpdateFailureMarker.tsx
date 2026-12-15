import { RegistryContext, useAtomValue } from "@effect/atom-react"
import type { TicketId } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { CircleAlert } from "@pp/ui/icons"
import { Tooltip, TooltipContent, TooltipTrigger } from "@pp/ui/tooltip"
import type * as Atom from "effect/reactivity/Atom"
import { use, useCallback, useSyncExternalStore } from "react"

import {
  getCoalescingFailures,
  subscribeCoalescingFailures
} from "@/api/viewMutation"
import type {
  TicketUpdateAtom,
  TicketUpdates
} from "@/features/tickets/atoms/ticketRows"
import { errorMessage } from "@/lib/errorMessage"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

export function UpdateFailureMarker({
  update,
  ticketId,
  failedUpdates
}: Readonly<{
  update: TicketUpdates
  ticketId: TicketId
  failedUpdates?: ReadonlySet<Atom.Atom<unknown>>
}>) {
  if (failedUpdates !== undefined) {
    if (failedUpdates.size === 0) return null
    const atom = update.patch(ticketId)
    return failedUpdates.has(atom) ? (
      <FailedUpdateAtomMarker update={atom} />
    ) : null
  }
  return <SubscribedUpdateFailureMarker update={update} ticketId={ticketId} />
}

function SubscribedUpdateFailureMarker({
  update,
  ticketId
}: Readonly<{ update: TicketUpdates; ticketId: TicketId }>) {
  const registry = use(RegistryContext)
  const subscribe = useCallback(
    (listener: () => void) => subscribeCoalescingFailures(registry, listener),
    [registry]
  )
  const getSnapshot = useCallback(
    () => getCoalescingFailures(registry),
    [registry]
  )
  const failed = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  if (failed.size === 0) return null
  const atom = update.patch(ticketId)
  if (!failed.has(atom)) return null
  return <FailedUpdateAtomMarker update={atom} />
}

function FailedUpdateAtomMarker({
  update
}: Readonly<{ update: TicketUpdateAtom }>) {
  return (
    <FailureMarker
      message={mutationErrorText(
        useAtomValue(update),
        errorMessage,
        m.tickets_row_update_error_fallback
      )}
    />
  )
}

export function FailureMarker({
  message
}: Readonly<{ message: string | null }>) {
  if (message === null) return null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="block-grip"
            tone="error"
            aria-label={`${m.tickets_row_update_error_fallback()} ${message}`}
          />
        }
      >
        <CircleAlert className="size-4" />
      </TooltipTrigger>
      <TooltipContent>{message}</TooltipContent>
    </Tooltip>
  )
}
