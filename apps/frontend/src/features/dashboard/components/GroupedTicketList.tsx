import { useAtomRefresh, useAtomValue } from "@effect/atom-react"
import { Button } from "@pp/ui/button"
import { ArrowRight, CalendarClock } from "@pp/ui/icons"
import { ListSectionBody } from "@pp/ui/list-section"
import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { ReadFailure } from "@/components/shell/ReadFailure"
import { ProjectIconTile } from "@/features/projects/components/ProjectIconTile"
import { getStatusIcon } from "@/features/statuses/lib/statusIcons"
import {
  dueSoonScope,
  myTicketBoard,
  myTickets,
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
import { useHeldView } from "@/hooks/useHeldView"
import { m } from "@/paraglide/messages"

import { DashboardRows } from "./DashboardTicket"
import { MyTicketsPagination } from "./MyTicketsPagination"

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
}>

export function DueSoonFirst({
  children,
  ...props
}: GroupedListProps &
  Readonly<{ children: (rest: GroupedListProps) => ReactNode }>) {
  const asked = myTicketsRequest(props.orgSlug, dueSoonScope(props.scope))
  const { req, result } = useHeldView(asked, useAtomValue(myTickets(asked)))
  const refresh = useAtomRefresh(myTickets(asked))
  const rest = { ...props, scope: { ...props.scope, due: "rest" as const } }
  return (
    <AsyncView
      result={result}
      onFailure={(failure) => (
        <ReadFailure failure={failure} onRetry={refresh} />
      )}
      onInitial={() => props.loading}
      onSuccess={({ value }) => (
        <div className="flex flex-1 flex-col gap-1">
          <GroupedSections
            {...props}
            empty={null}
            showProject
            update={myTicketUpdates(req)}
            groups={[
              {
                id: "due-soon",
                heading: {
                  label: m.org_dashboard_due_soon(),
                  icon: <CalendarClock className="size-4" strokeWidth={1.75} />
                },
                count: value.total,
                tickets: value.tickets,
                footer: (
                  <MyTicketsPagination
                    req={req}
                    nextCursor={value.nextCursor}
                    loaded={value.tickets.length}
                    total={value.total}
                  />
                )
              }
            ]}
          />
          {children(
            value.tickets.length === 0 ? rest : { ...rest, empty: null }
          )}
        </div>
      )}
    />
  )
}

export function ProjectGroupedList(props: GroupedListProps) {
  const asked = myTicketsByProjectRequest(props.orgSlug, props.scope)
  const { req, result } = useHeldView(
    asked,
    useAtomValue(myTicketsByProject(asked))
  )
  const refresh = useAtomRefresh(myTicketsByProject(asked))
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
  const asked = myTicketsRequest(props.orgSlug, props.scope)
  const { req, result } = useHeldView(asked, useAtomValue(myTicketBoard(asked)))
  const refresh = useAtomRefresh(myTicketBoard(asked))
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
          footer={
            <MyTicketsPagination
              req={req}
              nextCursor={value.nextCursor}
              loaded={value.columns.reduce(
                (sum, column) => sum + column.items.length,
                0
              )}
              total={value.total}
            />
          }
          groups={value.columns
            .filter(
              (column) =>
                (req.finished || column.phase !== "finished") &&
                column.count > 0
            )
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
                tickets: column.items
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
            to="/orgs/$orgSlug/projects/$slug/backlog"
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
  showProject,
  footer
}: GroupedListProps &
  Readonly<{
    groups: ReadonlyArray<Group>
    update: OrgTicketUpdates
    showProject: boolean
    footer?: ReactNode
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
      {footer}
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
            tickets={group.tickets}
            update={update}
            showProject={showProject}
          />
        )}
        {group.footer}
      </ListSectionBody>
    </div>
  )
}

const noop = () => {}
