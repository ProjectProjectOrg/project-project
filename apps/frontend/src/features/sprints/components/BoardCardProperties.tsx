import { useAtomValue } from "@effect/atom-react"
import {
  activeEstimate,
  estimationUnit,
  type Ticket,
  type TicketParent,
  type TicketPriority,
  isEpic
} from "@pp/shared"
import { Chip, ChipDots, ChipSeparator } from "@pp/ui/chip"
import { DropdownMenu, DropdownMenuContent } from "@pp/ui/dropdown-menu"
import { ChevronRight, Layers, Tag } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { MiddleTruncate } from "@pp/ui/middle-truncate"
import { TextLink } from "@pp/ui/text-link"
import { Link } from "@tanstack/react-router"
import {
  use,
  type ComponentProps,
  type ReactElement,
  type ReactNode
} from "react"

import { richChipColors } from "@/features/auth/atoms/auth"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { tagColorsFor, tagsRequest } from "@/features/tags/atoms/tags"
import { TagChip } from "@/features/tags/components/TagChip"
import { TagMenuBody } from "@/features/tags/components/TagMenuBody"
import { RowEstimate } from "@/features/tickets/components/ticket-list/EstimateField"
import { InListRow } from "@/features/tickets/components/ticket-list/inListRow"
import {
  FlagChip,
  RelationChipList,
  SubTicketsChip
} from "@/features/tickets/components/ticket-preview/PreviewChips"
import { TicketPreviewTrigger } from "@/features/tickets/components/ticket-preview/TicketPreview"
import { TypeGlyph } from "@/features/tickets/components/TypeGlyph"
import { useDisplayProperties } from "@/features/tickets/hooks/useDisplayProperties"
import { useEstimationMode } from "@/features/tickets/hooks/useEstimationMode"
import { useTicketTagMenu } from "@/features/tickets/hooks/useTicketTagMenu"
import { useTicketTypes } from "@/features/tickets/hooks/useTicketTypes"
import {
  PRIORITY_LABELS,
  PRIORITY_META
} from "@/features/tickets/lib/priorityMeta"
import { ticketHref } from "@/features/tickets/lib/ticketHref"
import type { TicketEdit } from "@/features/tickets/lib/ticketPatch"
import { TicketPreview } from "@/features/tickets/lib/ticketPreview"
import { resolveType, typeName } from "@/features/tickets/lib/ticketTypes"
import { hotkeyKeys } from "@/lib/appHotkeys"
import { m } from "@/paraglide/messages"
import { getLocale, type Locale } from "@/paraglide/runtime"

import { BoardCardGit } from "./BoardCardGit"
import {
  useOptionalBoardCardSettings,
  type BoardCardSettingsValue
} from "./BoardCardSettings"

const priorityAriaCache = new Map<string, string>()
const priorityLabelCache = new Map<string, string>()
const tagsMoreCache = new Map<string, string>()
const tagsMoreAriaCache = new Map<string, string>()
const tagsCountAriaCache = new Map<string, string>()

const cachedText = (
  cache: Map<string, string>,
  key: string,
  build: () => string
) => {
  let value = cache.get(key)
  if (value === undefined) {
    value = build()
    cache.set(key, value)
  }
  return value
}

export function BoardCardProperties(
  props: Readonly<{
    ticket: Ticket
    editable: boolean
    onPatch: (patch: TicketEdit) => void
    failure: ReactNode
  }>
) {
  const settings = useOptionalBoardCardSettings()
  return settings === null ? (
    <StandaloneBoardCardProperties {...props} />
  ) : (
    <BoardCardPropertiesView
      {...props}
      estimation={settings.estimation}
      unit={settings.unit}
      shows={settings.shows}
      types={settings.types}
      locale={settings.locale}
    />
  )
}

function StandaloneBoardCardProperties(
  props: Readonly<{
    ticket: Ticket
    editable: boolean
    onPatch: (patch: TicketEdit) => void
    failure: ReactNode
  }>
) {
  const estimation = useEstimationMode()
  const unit = estimationUnit(estimation)
  const { shows } = useDisplayProperties()
  const { orgSlug, slug } = useProjectRoute()
  const types = useTicketTypes(orgSlug, slug)
  return (
    <BoardCardPropertiesView
      {...props}
      estimation={estimation}
      unit={unit}
      shows={shows}
      types={types}
    />
  )
}

function BoardCardPropertiesView({
  ticket,
  editable,
  onPatch,
  failure,
  estimation,
  unit,
  shows,
  types,
  locale
}: Readonly<{
  ticket: Ticket
  editable: boolean
  onPatch: (patch: TicketEdit) => void
  failure: ReactNode
  estimation: BoardCardSettingsValue["estimation"]
  unit: BoardCardSettingsValue["unit"]
  shows: BoardCardSettingsValue["shows"]
  types: BoardCardSettingsValue["types"]
  locale?: Locale
}>) {
  // One order on every card: the fixed-width chips first, so they stand at
  // the same spot on every card, then the ones as long as their text (epic,
  // tags), which wrap last. Tags past two fold into "+N", previewed on hover.
  return (
    <>
      <PriorityChip
        priority={ticket.priority}
        editable={editable}
        locale={locale}
      />
      {shows("type") && (
        <TypeChip type={ticket.type} types={types} editable={editable} />
      )}
      <FlagChip ticket={ticket} locale={locale} />
      <ChipSeparator />
      {ticket.estimate !== null && unit !== null && shows("estimate") && (
        <fieldset disabled={!editable} className="contents">
          <RowEstimate
            unit={unit}
            ticket={ticket}
            mode={estimation}
            data-row-menu="estimate"
            className={cn(
              "tabular-nums",
              activeEstimate(ticket.estimate, estimation) !== null &&
                (unit === "time" ? timeChipWidth : twoCharChipWidth)
            )}
          />
        </fieldset>
      )}
      <SubTicketsChip ticket={ticket} locale={locale} />
      <RelationChipList ticket={ticket} shows={shows} />
      {shows("git") && <BoardCardGit ticket={ticket} />}
      {isEpic(ticket.parent) && shows("epic") && (
        <EpicChip epic={ticket.parent} />
      )}
      {shows("tags") && (
        <TagChips
          names={ticket.tags}
          onPatch={editable ? onPatch : undefined}
          max={2}
        />
      )}
      {failure}
    </>
  )
}

const twoCharChipWidth = "min-w-[calc(1.75rem+2ch)]"
const timeChipWidth = "min-w-[calc(1.75rem+4ch)]"

function PriorityChip({
  priority,
  editable,
  locale
}: Readonly<{ priority: TicketPriority; editable: boolean; locale?: Locale }>) {
  const activeLocale = locale ?? getLocale()
  const meta = PRIORITY_META[priority]
  const Icon = meta.icon
  const cacheKey = `${activeLocale}:${priority}`
  const label = cachedText(priorityLabelCache, cacheKey, () =>
    PRIORITY_LABELS[priority]()
  )
  const ariaLabel = cachedText(priorityAriaCache, cacheKey, () =>
    m.tickets_priority_aria_label({ label }, { locale: activeLocale })
  )
  return (
    <Chip
      interaction="press"
      shape="icon"
      disabled={!editable}
      onClick={(event) => event.stopPropagation()}
      aria-haspopup="menu"
      aria-label={ariaLabel}
      data-row-menu="priority"
      data-tooltip={label}
      data-tooltip-keys={hotkeyKeys("tickets.priority")}
    >
      <Icon
        className={cn("size-3 shrink-0", meta.className)}
        strokeWidth={1.75}
      />
    </Chip>
  )
}

function TypeChip({
  type,
  types,
  editable
}: Readonly<{
  type: Ticket["type"]
  types: BoardCardSettingsValue["types"]
  editable: boolean
}>) {
  const resolved = resolveType(types, type)
  const label = typeName(resolved)
  return (
    <Chip
      interaction="press"
      shape="icon"
      disabled={!editable}
      onClick={(event) => event.stopPropagation()}
      aria-haspopup="menu"
      aria-label={m.tickets_type_aria_label({ label })}
      data-row-menu="type"
      data-tooltip={label}
      data-tooltip-keys={hotkeyKeys("tickets.type")}
    >
      <TypeGlyph type={resolved} className="size-3" />
    </Chip>
  )
}

function EpicChip({ epic }: Readonly<{ epic: TicketParent }>) {
  const { orgSlug, slug } = useProjectRoute()
  const inListRow = use(InListRow)
  return (
    <TicketPreviewTrigger
      preview={TicketPreview.ticket({ id: epic.id })}
      render={
        <Chip
          kind="label"
          interaction="press"
          render={
            inListRow ? (
              <a
                href={ticketHref(orgSlug, slug, epic.id, undefined)}
                aria-label={epic.title}
                draggable={false}
              />
            ) : (
              <Link
                to="/orgs/$orgSlug/projects/$slug/tickets/$id"
                params={{ orgSlug, slug, id: epic.id }}
                preload="intent"
                draggable={false}
              />
            )
          }
        />
      }
    >
      <Layers className="size-3 shrink-0" strokeWidth={1.75} />
      <MiddleTruncate value={epic.title} />
    </TicketPreviewTrigger>
  )
}

export function ParentTicketCrumb({
  parent
}: Readonly<{ parent: TicketParent }>) {
  const { orgSlug, slug } = useProjectRoute()
  const inListRow = use(InListRow)
  return (
    <>
      <ChevronRight
        aria-hidden
        className="-mx-0.5 size-3.5 shrink-0 self-center"
        strokeWidth={1.75}
      />
      <TicketPreviewTrigger
        preview={TicketPreview.ticket({ id: parent.id })}
        render={
          <TextLink
            className="relative z-20 flex min-w-0"
            render={
              inListRow ? (
                <a
                  href={ticketHref(orgSlug, slug, parent.id, undefined)}
                  aria-label={parent.title}
                  draggable={false}
                />
              ) : (
                <Link
                  to="/orgs/$orgSlug/projects/$slug/tickets/$id"
                  params={{ orgSlug, slug, id: parent.id }}
                  preload="intent"
                  draggable={false}
                />
              )
            }
          />
        }
      >
        <span className="min-w-0 truncate">{parent.title}</span>
      </TicketPreviewTrigger>
    </>
  )
}

// The neutral chip behind "+N" and the folded dots on a narrow list.
const labelChip = (show: ComponentProps<typeof Chip>["show"]) => (
  <Chip kind="label" interaction="press" show={show} />
)

// A ticket's tags: the first `max` as chips, the rest behind "+N". With
// `collapse` (list rows), a narrow list folds them all into one chip of
// dots and a count.
export function TagChips(
  props: Readonly<{
    names: Ticket["tags"]
    onPatch?: (patch: TicketEdit) => void
    max?: number
    collapse?: boolean
    // With no labels, an empty chip that adds one ("Label"): a selected row
    // shows every field, so you can see where each goes.
    placeholder?: string
  }>
) {
  const settings = useOptionalBoardCardSettings()
  if (props.names.length === 0) {
    if (props.placeholder === undefined || !props.onPatch) return null
    return (
      <Chip interaction="press" aria-haspopup="menu" data-row-menu="tags">
        <Tag className="size-3 shrink-0" strokeWidth={1.75} />
        {props.placeholder}
      </Chip>
    )
  }
  return settings === null ? (
    <StandaloneTagChips {...props} />
  ) : (
    <TagChipsView
      {...props}
      colors={settings.tagColors}
      rich={settings.rich}
      locale={settings.locale}
    />
  )
}

function StandaloneTagChips(
  props: Readonly<{
    names: Ticket["tags"]
    onPatch?: (patch: TicketEdit) => void
    max?: number
    collapse?: boolean
    placeholder?: string
  }>
) {
  const { orgSlug, slug } = useProjectRoute()
  const colors = useAtomValue(tagColorsFor(tagsRequest(orgSlug, slug)))
  const rich = useAtomValue(richChipColors)
  return <TagChipsView {...props} colors={colors} rich={rich} />
}

function TagChipsView({
  names,
  onPatch,
  max,
  collapse = false,
  colors,
  rich,
  locale
}: Readonly<{
  names: Ticket["tags"]
  onPatch?: (patch: TicketEdit) => void
  max?: number
  collapse?: boolean
  colors: ReadonlyMap<string, string | null>
  rich: boolean
  locale?: Locale
}>) {
  const activeLocale = locale ?? getLocale()
  const shown = max === undefined ? names : names.slice(0, max)
  const hidden = names.slice(shown.length)
  const chip = (
    key: string,
    preview: ComponentProps<typeof TicketPreviewTrigger>["preview"],
    content: ReactNode,
    ariaLabel: string | undefined,
    button: ReactElement
  ) =>
    onPatch ? (
      <TicketPreviewTrigger
        key={key}
        preview={preview}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        data-row-menu="tags"
        render={button}
      >
        {content}
      </TicketPreviewTrigger>
    ) : (
      <TicketPreviewTrigger
        key={key}
        preview={preview}
        aria-label={ariaLabel}
        render={button}
      >
        {content}
      </TicketPreviewTrigger>
    )
  return (
    <>
      {shown.map((name) =>
        rich
          ? chip(
              name,
              TicketPreview.tag({ name }),
              <span className="truncate">{name}</span>,
              undefined,
              <TagChip
                color={colors.get(name)}
                render={<button type="button" />}
                className={
                  collapse ? "hidden min-w-0 @3xl/list:inline-flex" : "min-w-0"
                }
              />
            )
          : chip(
              name,
              TicketPreview.tag({ name }),
              <>
                <ChipDots colors={[colors.get(name)]} />
                <span className="truncate">{name}</span>
              </>,
              undefined,
              labelChip(collapse ? "wide" : "always")
            )
      )}
      {hidden.length > 0 &&
        chip(
          "more",
          TicketPreview.tags({ names: hidden }),
          <span className="tabular-nums">
            {cachedText(tagsMoreCache, `${activeLocale}:${hidden.length}`, () =>
              m.tags_more({ count: hidden.length }, { locale: activeLocale })
            )}
          </span>,
          cachedText(
            tagsMoreAriaCache,
            `${activeLocale}:${hidden.length}`,
            () =>
              m.tags_more_aria_label(
                { count: hidden.length },
                { locale: activeLocale }
              )
          ),
          labelChip(collapse ? "wide" : "always")
        )}
      {collapse &&
        chip(
          "all",
          TicketPreview.tags({ names }),
          <>
            <ChipDots colors={names.map((name) => colors.get(name))} />
            <span className="tabular-nums">{names.length}</span>
          </>,
          cachedText(
            tagsCountAriaCache,
            `${activeLocale}:${names.length}`,
            () =>
              m.tags_count_aria_label(
                { count: names.length },
                { locale: activeLocale }
              )
          ),
          labelChip("narrow")
        )}
    </>
  )
}

export function TagMenu({
  applied,
  onPatch,
  open,
  onOpenChange,
  anchor,
  finalFocus = false
}: Readonly<{
  applied: Ticket["tags"]
  onPatch: (patch: TicketEdit) => void
}> &
  Pick<ComponentProps<typeof DropdownMenu>, "open" | "onOpenChange"> &
  Pick<ComponentProps<typeof DropdownMenuContent>, "anchor" | "finalFocus">) {
  const menu = useTicketTagMenu(applied, onPatch)
  return (
    <DropdownMenu
      filterable={menu.filterable}
      open={open}
      onOpenChange={(next, details) => {
        menu.onOpenChange(next)
        onOpenChange?.(next, details)
      }}
    >
      <DropdownMenuContent
        anchor={anchor}
        align="start"
        sideOffset={6}
        className="w-56"
        finalFocus={finalFocus}
        onClick={(event) => event.stopPropagation()}
      >
        <TagMenuBody {...menu.body} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
