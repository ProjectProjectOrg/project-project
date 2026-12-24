import type { TicketId } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Play } from "@pp/ui/icons"

import { m } from "@/paraglide/messages"

import { workOn } from "../lib/workOn"

export function WorkOnButton({ id }: Readonly<{ id: TicketId }>) {
  return (
    <Button
      variant="ghost"
      size="square-7"
      className="shrink-0"
      aria-label={m.tickets_card_work_on({ id })}
      title={m.tickets_card_work_on({ id })}
      onClick={() => workOn(id)}
    >
      <Play className="size-3.5" />
    </Button>
  )
}
