import { TicketId } from "@pp/shared"
import { createFileRoute } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import {
  projectLibraryFor,
  projectLibraryRequest
} from "@/features/library/atoms/library"
import {
  descriptionHistoryRequest,
  ticketDescriptionHistory
} from "@/features/tickets/atoms/ticketDescriptionHistory"
import {
  ticketDetail,
  ticketRequest
} from "@/features/tickets/atoms/ticketDetail"
import { TicketDescriptionHistoryPage } from "@/features/tickets/components/description-history/TicketDescriptionHistoryPage"
import { m } from "@/paraglide/messages"

const decodeTicketId = Schema.decodeUnknownSync(TicketId)

const TicketHistorySearch = Schema.Struct({
  revision: Schema.optional(Schema.String)
})

export const Route = createFileRoute(
  "/_authed/orgs/$orgSlug/projects/$slug/tickets/$id_/history"
)({
  component: TicketDescriptionHistoryPage,
  validateSearch: Schema.toStandardSchemaV1(TicketHistorySearch),
  loader: ({ context, params }) => {
    const id = decodeTicketId(params.id)
    context.registry.mount(
      ticketDetail(ticketRequest(params.orgSlug, params.slug, id))
    )()
    context.registry.mount(
      ticketDescriptionHistory(
        descriptionHistoryRequest(params.orgSlug, params.slug, id)
      )
    )()
    context.registry.mount(
      projectLibraryFor(projectLibraryRequest(params.orgSlug, params.slug))
    )()
    return {
      crumb: [
        Crumb.ticket({ orgSlug: params.orgSlug, slug: params.slug, id }),
        Crumb.static({ label: m.tickets_history_crumb() })
      ]
    }
  }
})
