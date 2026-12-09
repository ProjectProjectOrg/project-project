import { useAtomSet } from "@effect/atom-react"
import { TicketPolicy } from "@pp/access/policies"
import { isEpic } from "@pp/shared"
import type { Member, Project, Ticket } from "@pp/shared"
import { BoardCard } from "@pp/ui/board-card"
import { ItemLink } from "@pp/ui/item-link"
import { TicketKey } from "@pp/ui/ticket-key"
import { Link } from "@tanstack/react-router"
import { memo, use } from "react"

import { usePointedTicket } from "@/features/command-menu/hooks/usePointedTicket"
import { ProjectChip } from "@/features/projects/components/ProjectChip"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import type { TicketUpdates } from "@/features/tickets/atoms/ticketRows"
import { AssigneeRowButton } from "@/features/tickets/components/ticket-list/AssigneeField"
import { InListRow } from "@/features/tickets/components/ticket-list/inListRow"
import { RowSources } from "@/features/tickets/components/ticket-list/rowSources"
import { sameRowProps } from "@/features/tickets/components/ticket-list/sameRowProps"
import { UpdateFailureMarker } from "@/features/tickets/components/ticket-list/UpdateFailureMarker"
import { TicketViewSourceContext } from "@/features/tickets/hooks/ticketViewSource"
import { useDisplayProperties } from "@/features/tickets/hooks/useDisplayProperties"
import { useShownTicket } from "@/features/tickets/hooks/useShownTicket"
import { selectionKey } from "@/features/tickets/lib/ticketSelection"
import { useProjectActor } from "@/hooks/useActor"

import { BoardCardChildren, useChildTicketsPreload } from "./BoardCardChildren"
import { BoardCardProperties, ParentTicketCrumb } from "./BoardCardProperties"

function SprintBoardCardImpl({
  update,
  pendingKey = false,
  ticket,
  members,
  project
}: Readonly<{
  update: TicketUpdates
  pendingKey?: boolean
  ticket: Ticket
  members: ReadonlyArray<Member>
  project?: Project
}>) {
  const { orgSlug, slug, projectReq } = useProjectRoute()
  const from = use(TicketViewSourceContext)
  const sources = use(RowSources)
  const onPatch = useAtomSet(update.patch(ticket.id))
  useShownTicket(orgSlug, slug, pendingKey ? null : ticket.id, from)
  const pointAt = usePointedTicket(orgSlug, slug, ticket, onPatch, update)
  const preloadChildren = useChildTicketsPreload(ticket)
  const actor = useProjectActor()
  const editable = TicketPolicy.canChange(actor, { content: true })
  const canAssign = TicketPolicy.canChange(actor, { assignees: true })
  const { shows } = useDisplayProperties()
  return (
    <InListRow value>
      <BoardCard
        ref={(element: HTMLDivElement | null) => {
          if (element === null) return undefined
          sources?.set(element, {
            ticket,
            members,
            update,
            editable,
            key: selectionKey(slug, ticket.id),
            project: projectReq,
            search: from
          })
          return () => sources?.drop(element)
        }}
        {...pointAt}
        data-board-card={ticket.id}
        flagged={ticket.flag !== null}
        onPointerEnter={(event) => {
          pointAt.onPointerEnter(event)
          preloadChildren()
        }}
        link={
          <ItemLink
            render={
              <Link
                to="/orgs/$orgSlug/projects/$slug/tickets/$id"
                params={{ orgSlug, slug, id: ticket.id }}
                search={from ?? {}}
                preload="intent"
              />
            }
            aria-label={
              pendingKey ? ticket.title : `${ticket.id} ${ticket.title}`
            }
            aria-haspopup="menu"
            aria-keyshortcuts="Shift+F10"
          />
        }
        meta={
          <>
            <TicketKey value={ticket.id} pending={pendingKey} />
            {ticket.parent && !isEpic(ticket.parent) && (
              <ParentTicketCrumb parent={ticket.parent} />
            )}
            {project === undefined ? null : (
              <ProjectChip orgSlug={orgSlug} project={project} />
            )}
          </>
        }
        assignee={
          shows("assignee") && (
            <fieldset disabled={!canAssign} className="contents">
              <AssigneeRowButton
                assignees={ticket.assignees}
                members={members}
                data-row-menu="assignee"
              />
            </fieldset>
          )
        }
        title={ticket.title}
        properties={
          <BoardCardProperties
            ticket={ticket}
            editable={editable}
            onPatch={onPatch}
            failure={<UpdateFailureMarker update={update.patch(ticket.id)} />}
          />
        }
      >
        <BoardCardChildren parent={ticket} />
      </BoardCard>
    </InListRow>
  )
}

export const SprintBoardCard = memo(SprintBoardCardImpl, sameRowProps)
