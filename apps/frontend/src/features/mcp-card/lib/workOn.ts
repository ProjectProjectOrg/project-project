import type { TicketId } from "@pp/shared"

import { m } from "@/paraglide/messages"

import { sendMessage } from "../hooks/useToolCall"

export const workOn = (id: TicketId) =>
  void sendMessage(m.tickets_card_work_on_message({ id }))
