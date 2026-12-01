import type { TicketId } from "@pp/shared"
import { TicketKey } from "@pp/ui/ticket-key"
import { Link } from "@tanstack/react-router"

import { ProjectIconDisplay } from "@/features/projects/components/ProjectIconDisplay"
import {
  useProject,
  useProjectRoute
} from "@/features/projects/hooks/useProject"

// The pane bar's lead: which project the ticket is in, and its key, which
// opens the full ticket page.
export function TicketPaneTitle({
  ticketId
}: Readonly<{ ticketId: TicketId }>) {
  const { orgSlug, slug } = useProjectRoute()
  const project = useProject()
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span aria-hidden className="grid w-7 shrink-0 place-items-center">
        <span
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- ProjectIcon's corners at 16px (28% of the size), clipping an uploaded icon the same way
          className="inline-flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] text-body leading-none corner-squircle"
        >
          <ProjectIconDisplay
            orgSlug={orgSlug}
            icon={project.icon}
            iconImage={project.iconImage}
            size={16}
          />
        </span>
      </span>
      <span className="truncate text-body font-semibold">{project.name}</span>
      <Link
        to="/orgs/$orgSlug/projects/$slug/tickets/$id"
        params={{ orgSlug, slug, id: ticketId }}
        className="shrink-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring hover:[&>*]:text-foreground"
      >
        <TicketKey value={ticketId} />
      </Link>
    </span>
  )
}
