import { RegistryContext } from "@effect/atom-react"
import { TicketPolicy } from "@pp/access/policies"
import { isEpic } from "@pp/shared"
import type { Member, Project, Ticket } from "@pp/shared"
import { BoardCard } from "@pp/ui/board-card"
import { ItemLink } from "@pp/ui/item-link"
import { TicketKey } from "@pp/ui/ticket-key"
import type * as Atom from "effect/reactivity/Atom"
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
import { ticketHref } from "@/features/tickets/lib/ticketHref"
import type { TicketEdit } from "@/features/tickets/lib/ticketPatch"
import { selectionKey } from "@/features/tickets/lib/ticketSelection"
import { useProjectActor } from "@/hooks/useActor"
import type { Locale } from "@/paraglide/runtime"

import { BoardCardChildren } from "./BoardCardChildren"
import { BoardCardProperties, ParentTicketCrumb } from "./BoardCardProperties"
import { useOptionalBoardCardSettings } from "./BoardCardSettings"

function useFallbackCardAccess() {
  const actor = useProjectActor()
  const { shows } = useDisplayProperties()
  return {
    editable: TicketPolicy.canChange(actor, { content: true }),
    canAssign: TicketPolicy.canChange(actor, { assignees: true }),
    shows
  }
}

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
  const settings = useOptionalBoardCardSettings()
  return settings === null ? (
    <StandaloneBoardCard
      update={update}
      pendingKey={pendingKey}
      ticket={ticket}
      members={members}
      project={project}
    />
  ) : (
    <BoardCardView
      update={update}
      pendingKey={pendingKey}
      ticket={ticket}
      members={members}
      project={project}
      editable={settings.editable}
      canAssign={settings.canAssign}
      shows={settings.shows}
      failedUpdates={settings.failedUpdates}
      locale={settings.locale}
    />
  )
}

function StandaloneBoardCard(
  props: Readonly<{
    update: TicketUpdates
    pendingKey: boolean
    ticket: Ticket
    members: ReadonlyArray<Member>
    project?: Project
  }>
) {
  const access = useFallbackCardAccess()
  return <BoardCardView {...props} {...access} />
}

function BoardCardView({
  update,
  pendingKey,
  ticket,
  members,
  project,
  editable,
  canAssign,
  shows,
  failedUpdates,
  locale
}: Readonly<{
  update: TicketUpdates
  pendingKey: boolean
  ticket: Ticket
  members: ReadonlyArray<Member>
  project?: Project
  editable: boolean
  canAssign: boolean
  shows: ReturnType<typeof useDisplayProperties>["shows"]
  failedUpdates?: ReadonlySet<Atom.Atom<unknown>>
  locale?: Locale
}>) {
  const { orgSlug, slug, projectReq } = useProjectRoute()
  const registry = use(RegistryContext)
  const from = use(TicketViewSourceContext)
  const sources = use(RowSources)
  const onPatch = (edit: TicketEdit) =>
    registry.set(update.patch(ticket.id), edit)
  useShownTicket(orgSlug, slug, pendingKey ? null : ticket.id, from)
  const pointAt = usePointedTicket(orgSlug, slug, ticket, onPatch, update)
  const href = ticketHref(orgSlug, slug, ticket.id, from)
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
        link={
          <ItemLink
            href={href}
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
                locale={locale}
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
            failure={
              <UpdateFailureMarker
                update={update}
                ticketId={ticket.id}
                failedUpdates={failedUpdates}
              />
            }
          />
        }
      >
        <BoardCardChildren parent={ticket} />
      </BoardCard>
    </InListRow>
  )
}

export const SprintBoardCard = memo(SprintBoardCardImpl, sameRowProps)
