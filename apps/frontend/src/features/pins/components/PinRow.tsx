import { useAtomSet } from "@effect/atom-react"
import { docName, sprintState, type PinTarget } from "@pp/shared"
import { FileText, Pin, PinOff } from "@pp/ui/icons"
import { SidebarRow, SidebarRowAction } from "@pp/ui/sidebar"
import { Link } from "@tanstack/react-router"

import { pinItem, pinsRequest, unpinItem } from "@/features/pins/atoms/pins"
import type { PinPrediction } from "@/features/pins/lib/pins"
import { SprintStateIcon } from "@/features/sprints/components/SprintChip"
import { sprintCountdown } from "@/features/sprints/lib/sprintDates"
import { countdownLabel } from "@/features/sprints/lib/sprintPresentation"
import { TicketStatusIcon } from "@/features/tickets/components/ticket-marks/TicketStatusIcon"
import { useShownTicket } from "@/features/tickets/hooks/useShownTicket"
import { m } from "@/paraglide/messages"

type PinRowProps = Readonly<{
  orgSlug: string
  slug: string
  target: PinTarget
  display: PinPrediction
  active: boolean
  highlight?: boolean
  onPinned?: () => void
}>

export function PinRow(props: PinRowProps & Readonly<{ pinned: boolean }>) {
  const req = pinsRequest(props.orgSlug)
  const pin = useAtomSet(pinItem({ req, slug: props.slug }))
  const unpin = useAtomSet(
    unpinItem({
      req,
      slug: props.slug,
      kind: props.target._tag,
      ref: props.target.ref
    })
  )
  return (
    <PinRowView
      {...props}
      live={!props.pinned}
      action={
        props.pinned ? (
          <SidebarRowAction
            label={m.chrome_sidebar_unpin()}
            onClick={() => unpin()}
          >
            <PinOff />
          </SidebarRowAction>
        ) : (
          <SidebarRowAction
            label={m.chrome_sidebar_pin()}
            onClick={() => {
              props.onPinned?.()
              pin({ payload: props.target, prediction: props.display })
            }}
          >
            <Pin />
          </SidebarRowAction>
        )
      }
    />
  )
}

function PinRowView({
  orgSlug,
  slug,
  target,
  display,
  active,
  highlight = false,
  live,
  action
}: PinRowProps & Readonly<{ live: boolean; action: React.ReactNode }>) {
  useShownTicket(
    orgSlug,
    slug,
    "ticket" in display ? display.ticket.id : null,
    undefined
  )
  if ("ticket" in display) {
    const { ticket } = display
    return (
      <SidebarRow
        live={live}
        active={active}
        highlight={highlight}
        icon={
          <TicketStatusIcon
            status={ticket.status}
            orgSlug={orgSlug}
            slug={slug}
          />
        }
        label={ticket.title}
        meta={<span className="text-micro tabular-nums">{ticket.id}</span>}
        dimmed={ticket.archivedAt !== null}
        action={action}
        render={
          <Link
            activeOptions={{ exact: true, includeSearch: false }}
            to="/orgs/$orgSlug/projects/$slug/tickets/$id"
            params={{ orgSlug, slug, id: ticket.id }}
          />
        }
      />
    )
  }
  if ("doc" in display)
    return (
      <SidebarRow
        live={live}
        active={active}
        highlight={highlight}
        icon={<FileText />}
        label={docName(display.doc.path)}
        action={action}
        render={
          <Link
            activeOptions={{ exact: true, includeSearch: false }}
            to="/orgs/$orgSlug/projects/$slug/docs/$id"
            params={{ orgSlug, slug, id: target.ref }}
          />
        }
      />
    )
  const { sprint } = display
  return (
    <SidebarRow
      live={live}
      active={active}
      highlight={highlight}
      icon={<SprintStateIcon sprint={sprint} size="sm" />}
      label={sprint.name}
      meta={
        sprintState(sprint) === "active"
          ? countdownLabel(sprintCountdown(sprint))
          : undefined
      }
      action={action}
      render={
        <Link
          activeOptions={{ exact: true, includeSearch: false }}
          to="/orgs/$orgSlug/projects/$slug/sprints/$groupId"
          params={{ orgSlug, slug, groupId: sprint.id }}
        />
      }
    />
  )
}
