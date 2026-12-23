import { attachmentDownloadUrl, isRasterImageContentType } from "@pp/shared"
import type { AttachmentRow, AttachmentTicketRef } from "@pp/shared"
import { formatAttachmentMarkdown } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Checkbox } from "@pp/ui/checkbox"
import { CopyButton } from "@pp/ui/copy-button"
import { Download, FileText } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { Reveal } from "@pp/ui/reveal"
import { Select, SelectTrigger } from "@pp/ui/select"
import { TooltipGroupTrigger } from "@pp/ui/tooltip"
import { Link, useNavigate } from "@tanstack/react-router"

import { dateLocale } from "@/lib/dateLocale"
import { formatBytes } from "@/lib/formatBytes"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"

import { hasThumbnail, isDeletable, STATUS_LABEL } from "./selection"

const refKey = (ref: AttachmentTicketRef) =>
  `${ref.projectSlug}/${ref.ticketId}`

export function Row({
  orgSlug,
  row,
  selected,
  onToggle,
  children
}: {
  orgSlug: string
  row: AttachmentRow
  selected: boolean
  onToggle: (id: string) => void
  children?: React.ReactNode
}) {
  const locale = getLocale()
  const navigate = useNavigate()
  const only = row.tickets.length === 1 ? row.tickets[0] : undefined

  const openTicket = (ref: AttachmentTicketRef) =>
    navigate({
      to: "/orgs/$orgSlug/projects/$slug/tickets/$id",
      params: { orgSlug, slug: ref.projectSlug, id: ref.ticketId }
    })

  return (
    <tr
      className={cn(
        "group/reveal border-b border-border transition-colors hover:surface-lit",
        only && "cursor-pointer"
      )}
      tabIndex={only ? 0 : undefined}
      onKeyDown={(event) => {
        if (
          only &&
          event.key === "Enter" &&
          event.target === event.currentTarget
        )
          void openTicket(only)
      }}
      onClick={(event) => {
        if (!only || event.defaultPrevented) return
        if (event.target instanceof Element && event.target.closest("a")) return
        if (window.getSelection()?.type === "Range") return
        void openTicket(only)
      }}
    >
      <td className="w-6 px-2 py-2 align-middle">
        {isDeletable(row) ? (
          <Checkbox
            checked={selected}
            onCheckedChange={() => onToggle(row.id)}
            onClick={(event) => event.stopPropagation()}
            aria-label={m.attachments_select_row({ filename: row.filename })}
          />
        ) : null}
      </td>

      <td className="w-full max-w-0 px-2 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <Thumbnail row={row} />
          <div className="flex min-w-0 flex-col">
            <span className="text-body tabular-nums max-sm:line-clamp-2 max-sm:wrap-anywhere sm:truncate">
              {row.filename}
            </span>
            <span className="flex items-center gap-1.5 text-caption whitespace-nowrap text-muted-foreground tabular-nums sm:hidden">
              <TicketCell orgSlug={orgSlug} row={row} onOpen={openTicket} />
              <span aria-hidden>·</span>
              {formatBytes(row.byteSize, locale)}
              <span aria-hidden>·</span>
              {STATUS_LABEL[row.status]()}
            </span>
          </div>
        </div>
      </td>

      <td className="max-w-45 truncate px-2 py-2 text-body text-muted-foreground max-sm:hidden">
        {row.projectSlug ?? m.attachments_project_deleted()}
      </td>

      <td className="px-2 py-2 text-body whitespace-nowrap max-sm:hidden">
        <TicketCell orgSlug={orgSlug} row={row} onOpen={openTicket} />
      </td>

      <td className="px-2 py-2 text-right text-body whitespace-nowrap text-muted-foreground tabular-nums max-sm:hidden">
        {formatBytes(row.byteSize, locale)}
      </td>

      <td
        className={cn(
          "px-2 py-2 text-body whitespace-nowrap max-sm:hidden",
          row.status === "orphaned"
            ? "text-foreground"
            : "text-muted-foreground"
        )}
      >
        {STATUS_LABEL[row.status]()}
      </td>

      <td className="px-2 py-2 text-body whitespace-nowrap text-muted-foreground max-sm:hidden">
        {row.createdAt.toLocaleDateString(dateLocale())}
      </td>

      <td
        className="px-2 py-2 text-right whitespace-nowrap"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-end gap-0.5">
          <Reveal>
            <TooltipGroupTrigger
              tooltip={m.attachments_copy_markdown()}
              render={<span className="inline-flex" />}
            >
              <CopyButton
                nativeTitle={false}
                value={formatAttachmentMarkdown({
                  kind: isRasterImageContentType(row.contentType)
                    ? "image"
                    : "file",
                  alt: row.filename,
                  url: row.url
                })}
                copyLabel={m.attachments_copy_markdown()}
                copiedLabel={m.attachments_copied()}
              />
            </TooltipGroupTrigger>
          </Reveal>
          <Reveal>
            <TooltipGroupTrigger
              tooltip={m.attachments_download()}
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  render={
                    <a
                      href={attachmentDownloadUrl(orgSlug, row.id)}
                      aria-label={m.attachments_download()}
                      download={row.filename}
                    />
                  }
                />
              }
            >
              <Download strokeWidth={1.75} />
            </TooltipGroupTrigger>
          </Reveal>
          {children}
        </div>
      </td>
    </tr>
  )
}

function TicketCell({
  orgSlug,
  row,
  onOpen
}: {
  orgSlug: string
  row: AttachmentRow
  onOpen: (ref: AttachmentTicketRef) => void
}) {
  if (row.projectImage && row.tickets.length === 0) {
    if (row.projectSlug === null) {
      return (
        <span className="text-muted-foreground">
          {m.attachments_project_image()}
        </span>
      )
    }
    return (
      <Link
        to="/settings/orgs/$orgSlug/projects/$slug/general"
        params={{ orgSlug, slug: row.projectSlug }}
        className="transition-colors hover:text-foreground"
      >
        {m.attachments_project_image()}
      </Link>
    )
  }
  if (row.inDoc && row.tickets.length === 0) {
    return <span className="text-muted-foreground">{m.attachments_doc()}</span>
  }
  if (row.tickets.length === 0) {
    return (
      <span
        className="text-muted-foreground tabular-nums"
        title={m.attachments_ticket_unreferenced()}
      >
        —
      </span>
    )
  }

  const first = row.tickets[0]

  if (row.tickets.length === 1) {
    return (
      <Link
        to="/orgs/$orgSlug/projects/$slug/tickets/$id"
        params={{ orgSlug, slug: first.projectSlug, id: first.ticketId }}
        className="text-muted-foreground tabular-nums transition-colors hover:text-foreground"
      >
        {first.ticketId}
      </Link>
    )
  }

  return (
    <div
      role="presentation"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <Select
        value={null}
        onValueChange={(value) => {
          const ref = row.tickets.find((entry) => refKey(entry) === value)
          if (ref) onOpen(ref)
        }}
        items={row.tickets.map((ref) => ({
          value: refKey(ref),
          label: ref.ticketId
        }))}
      >
        <SelectTrigger
          size="compact"
          className="w-auto tabular-nums"
          placeholder={m.attachments_ticket_count({
            count: row.tickets.length
          })}
          selectedLabel={m.attachments_ticket_count({
            count: row.tickets.length
          })}
          aria-label={m.attachments_ticket_pick()}
        />
      </Select>
    </div>
  )
}

function Thumbnail({ row }: { row: AttachmentRow }) {
  if (!hasThumbnail(row)) {
    return (
      <span className="flex size-8 shrink-0 items-center justify-center rounded-tile border border-border text-muted-foreground">
        <FileText className="size-4" strokeWidth={1.75} />
      </span>
    )
  }
  return (
    <img
      src={row.url}
      alt={m.attachments_thumbnail_alt({ filename: row.filename })}
      loading="lazy"
      className="size-8 shrink-0 rounded-tile border border-border object-cover"
    />
  )
}
