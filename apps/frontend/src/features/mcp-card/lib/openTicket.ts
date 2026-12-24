import type { TicketId } from "@pp/shared"

import { ticketHref } from "@/features/tickets/lib/ticketHref"

import { openLink, type Scope } from "../hooks/useToolCall"

const appUrl =
  document.querySelector<HTMLMetaElement>('meta[name="pp-app-url"]')?.content ??
  ""

export const openTicket = (scope: Scope, id: TicketId) =>
  void openLink(
    appUrl + ticketHref(scope.orgSlug, scope.projectSlug, id, undefined)
  )
