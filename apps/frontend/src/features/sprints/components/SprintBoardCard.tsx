import { useAtomSet } from "@effect/atom-react"
import { TicketPolicy } from "@pp/access/policies"
import { isEpic } from "@pp/shared"
import type { Member, Project, Ticket } from "@pp/shared"
import { BoardCard } from "@pp/ui/board-card"
import { DeferredDropdownMenus } from "@pp/ui/dropdown-menu"
import { ItemLink } from "@pp/ui/item-link"
import { TicketKey } from "@pp/ui/ticket-key"
import { Link } from "@tanstack/react-router"
import { memo, type ReactNode, use } from "react"

import { usePointedTicket } from "@/features/command-menu/hooks/usePointedTicket"
import { ProjectChip } from "@/features/projects/components/ProjectChip"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import type { TicketUpdates } from "@/features/tickets/atoms/ticketRows"
import { AssigneeField } from "@/features/tickets/components/ticket-list/AssigneeField"
import { UpdateFailureMarker } from "@/features/tickets/components/ticket-list/UpdateFailureMarker"
import { TicketContextMenu } from "@/features/tickets/components/ticket-menu/TicketMenu"
import { TicketViewSourceContext } from "@/features/tickets/hooks/ticketViewSource"
import { useDisplayProperties } from "@/features/tickets/hooks/useDisplayProperties"
import { useShownTicket } from "@/features/tickets/hooks/useShownTicket"
import type { TicketEdit } from "@/features/tickets/lib/ticketPatch"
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
  // On a board that mixes projects: the ticket's project, shown as a chip.
  project?: Project
}>) {
  const onPatch = useAtomSet(update.patch(ticket.id))
  return (
    <BoardCardFields
      pendingKey={pendingKey}
      ticket={ticket}
      members={members}
      onPatch={onPatch}
      actions={update}
      failure={<UpdateFailureMarker update={update.patch(ticket.id)} />}
      project={project}
    />
  )
}

function BoardCardFields({
  pendingKey,
  ticket,
  members,
  onPatch,
  failure,
  actions,
  project
}: Readonly<{
  ticket: Ticket
  members: ReadonlyArray<Member>
  pendingKey: boolean
  onPatch: (patch: TicketEdit) => void
  actions: Pick<TicketUpdates, "mark" | "remove">
  failure: ReactNode
  project?: Project
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const from = use(TicketViewSourceContext)
  useShownTicket(orgSlug, slug, pendingKey ? null : ticket.id, from)
  const pointAt = usePointedTicket(orgSlug, slug, ticket, onPatch, actions)
  const preloadChildren = useChildTicketsPreload(ticket)
  const actor = useProjectActor()
  const editable = TicketPolicy.canChange(actor, { content: true })
  const canAssign = TicketPolicy.canChange(actor, { assignees: true })
  const { shows } = useDisplayProperties()
  return (
    <DeferredDropdownMenus>
      <TicketContextMenu
        ticket={ticket}
        members={members}
        onPatch={onPatch}
        {...actions}
        fromList
      >
        <BoardCard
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
                <AssigneeField
                  ticket={ticket}
                  members={members}
                  variant="card"
                  onPatch={onPatch}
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
              failure={failure}
            />
          }
        >
          <BoardCardChildren parent={ticket} />
        </BoardCard>
      </TicketContextMenu>
    </DeferredDropdownMenus>
  )
}

export const SprintBoardCard = memo(SprintBoardCardImpl)
