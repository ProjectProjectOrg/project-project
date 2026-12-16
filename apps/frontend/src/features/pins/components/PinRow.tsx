import { useAtomSet } from "@effect/atom-react"
import { PinTarget, sprintState } from "@pp/shared"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger
} from "@pp/ui/context-menu"
import { DropdownMenuItem, DropdownMenuSeparator } from "@pp/ui/dropdown-menu"
import { FileText, Hash, Link2, Pin, PinOff } from "@pp/ui/icons"
import { SidebarRow, SidebarRowAction } from "@pp/ui/sidebar"
import { Link } from "@tanstack/react-router"
import * as Schema from "effect/Schema"
import type { ReactElement, ReactNode } from "react"

import { pinItem, pinsRequest, unpinItem } from "@/features/pins/atoms/pins"
import type { PinItem, RowPrediction } from "@/features/pins/lib/pins"
import { SprintStateIcon } from "@/features/sprints/components/SprintChip"
import { sprintPath } from "@/features/sprints/lib/sprintCommands"
import { sprintCountdown } from "@/features/sprints/lib/sprintDates"
import { countdownLabel } from "@/features/sprints/lib/sprintPresentation"
import { TicketStatusIcon } from "@/features/tickets/components/ticket-marks/TicketStatusIcon"
import { useShownTicket } from "@/features/tickets/hooks/useShownTicket"
import { ticketUrl } from "@/features/tickets/lib/ticketClipboard"
import { m } from "@/paraglide/messages"

const isPinTarget = Schema.is(PinTarget)

const copy = (text: string) => void navigator.clipboard.writeText(text)

type PinRowProps = Readonly<{
  orgSlug: string
  slug: string
  target: PinItem
  display: RowPrediction
  active: boolean
  highlight?: boolean
  onPinned?: () => void
}>

type PinToggle = Readonly<{
  label: string
  icon: typeof Pin
  run: () => void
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
  const toggle: PinToggle = props.pinned
    ? { label: m.chrome_sidebar_unpin(), icon: PinOff, run: () => unpin() }
    : {
        label: m.chrome_sidebar_pin(),
        icon: Pin,
        run: () => {
          if (!isPinTarget(props.target)) return
          props.onPinned?.()
          pin({ payload: props.target, prediction: props.display })
        }
      }
  return <PinRowView {...props} live={!props.pinned} toggle={toggle} />
}

function PinRowView({
  orgSlug,
  slug,
  target,
  display,
  active,
  highlight = false,
  live,
  toggle
}: PinRowProps & Readonly<{ live: boolean; toggle: PinToggle }>) {
  useShownTicket(
    orgSlug,
    slug,
    "ticket" in display ? display.ticket.id : null,
    undefined
  )
  const action = (
    <SidebarRowAction label={toggle.label} onClick={toggle.run}>
      <toggle.icon />
    </SidebarRowAction>
  )
  if ("ticket" in display) {
    const { ticket } = display
    return (
      <PinContextMenu
        toggle={toggle}
        row={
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
        }
      >
        <DropdownMenuItem onClick={() => copy(ticket.id)}>
          <Hash className="size-4" strokeWidth={1.75} />
          {m.tickets_menu_copy_id()}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => copy(ticketUrl({ orgSlug, slug }, ticket.id))}
        >
          <Link2 className="size-4" strokeWidth={1.75} />
          {m.tickets_menu_copy_url()}
        </DropdownMenuItem>
      </PinContextMenu>
    )
  }
  if ("doc" in display)
    return (
      <SidebarRow
        live={live}
        active={active}
        highlight={highlight}
        icon={<FileText />}
        label={display.doc.title}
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
    <PinContextMenu
      toggle={toggle}
      row={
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
      }
    >
      <DropdownMenuItem
        onClick={() =>
          copy(`${window.location.origin}${sprintPath(orgSlug, slug, sprint)}`)
        }
      >
        <Link2 className="size-4" strokeWidth={1.75} />
        {m.sprints_command_copy_link()}
      </DropdownMenuItem>
    </PinContextMenu>
  )
}

function PinContextMenu({
  row,
  toggle,
  children
}: Readonly<{ row: ReactElement; toggle: PinToggle; children: ReactNode }>) {
  return (
    <ContextMenu>
      <ContextMenuTrigger render={row} />
      <ContextMenuContent className="w-52">
        {children}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={toggle.run}>
          <toggle.icon className="size-4" strokeWidth={1.75} />
          {toggle.label}
        </DropdownMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
