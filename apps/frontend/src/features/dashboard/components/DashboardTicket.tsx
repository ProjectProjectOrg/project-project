import { useAtomValue } from "@effect/atom-react"
import { TicketPolicy } from "@pp/access/policies"
import type { Member } from "@pp/shared"
import { boardCardSlotClass } from "@pp/ui/board-column"
import { ItemList } from "@pp/ui/item-list"
import * as Result from "effect/reactivity/AsyncResult"
import { use, type ReactNode } from "react"

import { currentUserId } from "@/features/auth/atoms/auth"
import { ProjectChipShown } from "@/features/dashboard/hooks/useMyTicketsView"
import {
  project,
  projectActor,
  projectRequest
} from "@/features/projects/atoms/projects"
import { ProjectContext } from "@/features/projects/hooks/useProject"
import { SprintBoardCard } from "@/features/sprints/components/SprintBoardCard"
import type {
  OrgTicket,
  OrgTicketUpdates
} from "@/features/tickets/atoms/myTickets"
import { Row } from "@/features/tickets/components/ticket-list/Row"
import { RowSettings } from "@/features/tickets/components/ticket-list/RowSettings"

const NO_MEMBERS: ReadonlyArray<Member> = []

const useTicketUpdates = (update: OrgTicketUpdates, item: OrgTicket) => {
  const viewerId = useAtomValue(currentUserId)
  return update({
    viewerId: viewerId ?? "",
    projectSlug: item.project.slug
  })
}

const useProjectMembers = (orgSlug: string, slug: string) => {
  const result = useAtomValue(project(projectRequest(orgSlug, slug)))
  return Result.isSuccess(result) ? result.value.members : NO_MEMBERS
}

type DashboardTicketProps = Readonly<{
  orgSlug: string
  item: OrgTicket
  update: OrgTicketUpdates
}>

type DashboardRowProps = DashboardTicketProps &
  Readonly<{
    showProject: boolean
  }>

export function DashboardRow({
  orgSlug,
  item,
  update,
  showProject
}: DashboardRowProps) {
  const updates = useTicketUpdates(update, item)
  const chip = use(ProjectChipShown) && showProject
  const projectReq = projectRequest(orgSlug, item.project.slug)
  const members = useProjectMembers(orgSlug, item.project.slug)
  const editable = TicketPolicy.canChange(
    useAtomValue(projectActor(projectReq)),
    { content: true }
  )
  return (
    <Row
      showSprint={false}
      project={chip ? item.project : undefined}
      ticket={item.ticket}
      members={members}
      editable={editable}
      update={updates}
    />
  )
}

function ProjectRowSettings({
  orgSlug,
  slug,
  children
}: Readonly<{ orgSlug: string; slug: string; children: ReactNode }>) {
  return (
    <ProjectContext value={projectRequest(orgSlug, slug)}>
      <RowSettings>{children}</RowSettings>
    </ProjectContext>
  )
}

const sharedProject = (tickets: ReadonlyArray<OrgTicket>) => {
  const slug = tickets[0]?.project.slug
  return slug !== undefined &&
    tickets.every((item) => item.project.slug === slug)
    ? slug
    : null
}

export function DashboardCard({ orgSlug, item, update }: DashboardTicketProps) {
  const updates = useTicketUpdates(update, item)
  const chip = use(ProjectChipShown)
  const projectReq = projectRequest(orgSlug, item.project.slug)
  const members = useProjectMembers(orgSlug, item.project.slug)
  return (
    <ProjectContext.Provider value={projectReq}>
      <div className={boardCardSlotClass}>
        <SprintBoardCard
          ticket={item.ticket}
          members={members}
          update={updates}
          project={chip ? item.project : undefined}
        />
      </div>
    </ProjectContext.Provider>
  )
}

export function DashboardRows({
  orgSlug,
  tickets,
  update,
  showProject = true
}: Readonly<{
  orgSlug: string
  tickets: ReadonlyArray<OrgTicket>
  update: OrgTicketUpdates
  showProject?: boolean
}>) {
  const shared = sharedProject(tickets)
  const rows = (
    <ItemList.Rows
      rowKeys={tickets.map((item) => `${item.project.slug}/${item.ticket.id}`)}
    >
      {(index) => {
        const item = tickets[index]
        const row = (
          <DashboardRow
            orgSlug={orgSlug}
            item={item}
            update={update}
            showProject={showProject}
          />
        )
        return shared === null ? (
          <ProjectRowSettings orgSlug={orgSlug} slug={item.project.slug}>
            {row}
          </ProjectRowSettings>
        ) : (
          row
        )
      }}
    </ItemList.Rows>
  )
  return shared === null ? (
    rows
  ) : (
    <ProjectRowSettings orgSlug={orgSlug} slug={shared}>
      {rows}
    </ProjectRowSettings>
  )
}
