import { useAtomRefresh, useAtomValue } from "@effect/atom-react"
import { Button } from "@pp/ui/button"
import { ArrowRight } from "@pp/ui/icons"
import { ListSectionBody } from "@pp/ui/list-section"
import { Link } from "@tanstack/react-router"
import { useState, type ReactNode } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { ReadFailure } from "@/components/shell/ReadFailure"
import { ProjectIconTile } from "@/features/projects/components/ProjectIconTile"
import { getStatusIcon } from "@/features/statuses/lib/statusIcons"
import {
  myTicketBoard,
  myTicketsByProject,
  myTicketsByProjectRequest,
  myTicketsRequest,
  type MyTicketsScope,
  myTicketUpdates,
  projectTicketUpdates,
  type OrgTicket,
  type OrgTicketUpdates,
  type ProjectTicketGroup
} from "@/features/tickets/atoms/myTickets"
import { useCollapsedInSet } from "@/features/tickets/components/ticket-list/sectionCollapse"
import {
  SectionHeader,
  type SectionHeading
} from "@/features/tickets/components/ticket-list/SectionHeader"
import { m } from "@/paraglide/messages"

import { DashboardRows } from "./DashboardTicket"
import {
  COMPACT_TICKET_LIMIT,
  MyTicketsPagination,
  RevealMoreButton
} from "./MyTicketsPagination"

export type DashboardGrouping = "project" | "status" | "none"

type GroupedListProps = Readonly<{
  orgSlug: string
  scope: MyTicketsScope
  collapseKey: string
  loading: ReactNode
  empty: ReactNode
}>

type Group = Readonly<{
  id: string
  heading: SectionHeading
  count: number
  tickets: ReadonlyArray<OrgTicket>
  footer?: ReactNode
  expandable?: Readonly<{ pagination: ReactNode }>
}>

export function ProjectGroupedList(props: GroupedListProps) {
  const req = myTicketsByProjectRequest(props.orgSlug, props.scope)
  const result = useAtomValue(myTicketsByProject(req))
  const refresh = useAtomRefresh(myTicketsByProject(req))
  return (
    <AsyncView
      result={result}
      onFailure={(failure) => (
        <ReadFailure failure={failure} onRetry={refresh} />
      )}
      onInitial={() => props.loading}
      onSuccess={({ value }) => (
        <GroupedSections
          {...props}
          showProject={false}
          update={projectTicketUpdates(req)}
          groups={value.groups.map((group) => ({
            id: group.project.slug,
            heading: {
              label: group.project.name,
              icon: (
                <ProjectIconTile
                  orgSlug={req.params.orgSlug}
                  icon={group.project.icon}
                  iconImage={group.project.iconImage}
                  color={group.project.color}
                  tone={group.project.tone}
                  colors={group.project.colors}
                  size="xs"
                  seed={group.project.slug}
                />
              )
            },
            count: group.total,
            tickets: group.tickets,
            footer:
              group.total > group.tickets.length ? (
                <ViewAllInProject orgSlug={req.params.orgSlug} group={group} />
              ) : undefined
          }))}
        />
      )}
    />
  )
}

export function StatusGroupedList(props: GroupedListProps) {
  const req = myTicketsRequest(props.orgSlug, props.scope)
  const result = useAtomValue(myTicketBoard(req))
  const refresh = useAtomRefresh(myTicketBoard(req))
  return (
    <AsyncView
      result={result}
      onFailure={(failure) => (
        <ReadFailure failure={failure} onRetry={refresh} />
      )}
      onInitial={() => props.loading}
      onSuccess={({ value }) => (
        <GroupedSections
          {...props}
          showProject
          update={myTicketUpdates(req)}
          groups={value.columns
            .filter((column) => column.phase !== "finished" && column.count > 0)
            .map((column) => {
              const Icon = getStatusIcon(column.icon)
              return {
                id: column.key,
                heading: {
                  label: column.label,
                  icon: (
                    <Icon
                      className="size-4"
                      style={{ color: column.color }}
                      strokeWidth={1.75}
                    />
                  )
                },
                count: column.count,
                tickets: column.items,
                expandable: {
                  pagination: (
                    <MyTicketsPagination
                      req={req}
                      nextCursor={value.nextCursor}
                      loaded={value.columns.reduce(
                        (sum, candidate) => sum + candidate.items.length,
                        0
                      )}
                      total={value.total}
                    />
                  )
                }
              }
            })}
        />
      )}
    />
  )
}

function ViewAllInProject({
  orgSlug,
  group
}: Readonly<{ orgSlug: string; group: ProjectTicketGroup }>) {
  return (
    <div className="flex justify-center py-2">
      <Button
        variant="tertiary"
        size="sm"
        trailingIcon={ArrowRight}
        render={
          <Link
            to="/orgs/$orgSlug/projects/$slug"
            params={{ orgSlug, slug: group.project.slug }}
            search={{ assignee: ["mine"] }}
          />
        }
      >
        {m.org_dashboard_view_all_in_project({
          count: group.total,
          project: group.project.name
        })}
      </Button>
    </div>
  )
}

function GroupedSections({
  orgSlug,
  collapseKey,
  empty,
  groups,
  update,
  showProject
}: GroupedListProps &
  Readonly<{
    groups: ReadonlyArray<Group>
    update: OrgTicketUpdates
    showProject: boolean
  }>) {
  if (groups.every((group) => group.tickets.length === 0)) return empty
  return (
    <>
      <div className="flex flex-col gap-1">
        {groups.map((group) => (
          <GroupSection
            key={group.id}
            orgSlug={orgSlug}
            collapseKey={collapseKey}
            group={group}
            update={update}
            showProject={showProject}
          />
        ))}
      </div>
    </>
  )
}

function GroupSection({
  orgSlug,
  collapseKey,
  group,
  update,
  showProject
}: Readonly<{
  orgSlug: string
  collapseKey: string
  group: Group
  update: OrgTicketUpdates
  showProject: boolean
}>) {
  const [collapsed, toggle] = useCollapsedInSet(
    collapseKey,
    group.id,
    undefined
  )
  const [expanded, setExpanded] = useState(false)
  const limited = group.expandable !== undefined && !expanded
  const shown = limited
    ? group.tickets.slice(0, COMPACT_TICKET_LIMIT)
    : group.tickets
  return (
    <div className="flex flex-col">
      <SectionHeader
        heading={group.heading}
        count={group.count}
        collapsed={collapsed}
        creating={false}
        canCreate={false}
        onToggleCollapsed={toggle}
        onStartCreate={noop}
        onDismissCreate={noop}
        creator={null}
      />
      <ListSectionBody collapsed={collapsed}>
        {group.tickets.length === 0 ? (
          <div className="px-3 py-4 text-center text-caption text-muted-foreground">
            —
          </div>
        ) : (
          <DashboardRows
            orgSlug={orgSlug}
            tickets={shown}
            update={update}
            showProject={showProject}
          />
        )}
        {group.footer}
        {limited && group.count > shown.length && (
          <RevealMoreButton
            remaining={group.count - shown.length}
            onReveal={() => setExpanded(true)}
          />
        )}
        {group.expandable !== undefined &&
          expanded &&
          group.tickets.length < group.count &&
          group.expandable.pagination}
      </ListSectionBody>
    </div>
  )
}

const noop = () => {}
