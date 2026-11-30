import { Badge } from "@pp/ui/badge"
import { Button } from "@pp/ui/button"
import { Columns3, Rows3, Search, SlidersHorizontal, X } from "@pp/ui/icons"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput
} from "@pp/ui/input-group"
import { KbdShortcut } from "@pp/ui/kbd"
import {
  Popover,
  PopoverContent,
  PopoverFooter,
  PopoverTrigger
} from "@pp/ui/popover"
import { SegmentedTabs, type SegmentedItem } from "@pp/ui/segmented-tabs"
import { Switch } from "@pp/ui/switch"
import { TextSwap } from "@pp/ui/text-swap"
import { ToolbarButton } from "@pp/ui/toolbar-button"
import { useRef } from "react"

import {
  GROUPING_OPTIONS,
  type MyTicketsView
} from "@/features/dashboard/components/DashboardSections"
import type { MyTicketsViewState } from "@/features/dashboard/hooks/useMyTicketsView"
import { useTicketSearch } from "@/features/tickets/components/ticket-list/search"
import {
  OptionPicker,
  ToolbarChevron
} from "@/features/tickets/components/ticket-list/toolbar/shared"
import { PROPERTY_LABELS } from "@/features/tickets/components/ticket-list/toolbar/ViewOptions"
import { DISPLAY_PROPERTIES } from "@/features/tickets/hooks/useDisplayProperties"
import { useGlobalShortcut } from "@/hooks/useGlobalShortcut"
import { appHotkeys } from "@/lib/appHotkeys"
import { keyLabels } from "@/lib/keyLabels"
import { m } from "@/paraglide/messages"

const VIEW_ITEMS: ReadonlyArray<SegmentedItem<MyTicketsView>> = [
  { key: "list", label: m.tickets_view_list(), icon: Rows3 },
  { key: "board", label: m.tickets_view_board(), icon: Columns3 }
]

// My tickets leaves out what rows here never show: the sprint (rows don't
// load each project's sprints) and the assignee (always you) stays offered
// but starts hidden.
const OFFERED = DISPLAY_PROPERTIES.filter((property) => property !== "sprint")

// The backlog's search and View options, for the tickets assigned to you.
export function MyTicketsToolbar({
  q,
  onSearch,
  view,
  onViewChange,
  options,
  onWarmFinished
}: Readonly<{
  q: string
  onSearch: (q: string | undefined) => void
  view: MyTicketsView
  onViewChange: (view: MyTicketsView) => void
  options: MyTicketsViewState
  onWarmFinished: () => void
}>) {
  const changed = options.changed > 0
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchField q={q} onSearch={onSearch} />
      <Popover>
        <PopoverTrigger
          render={
            <ToolbarButton
              active={changed}
              aria-label={
                changed
                  ? m.tickets_view_options_changed_aria_label({
                      count: options.changed
                    })
                  : m.tickets_view_options_label()
              }
            />
          }
        >
          <SlidersHorizontal className="size-4" strokeWidth={1.75} />
          {m.tickets_view_options_label()}
          {changed && (
            <Badge variant="count" active>
              <TextSwap speed="fast">{String(options.changed)}</TextSwap>
            </Badge>
          )}
          <ToolbarChevron />
        </PopoverTrigger>
        <PopoverContent
          aria-label={m.tickets_view_options_label()}
          align="end"
          side="bottom"
          className="flex w-80 max-w-[calc(100vw-1rem)] flex-col overflow-hidden p-0"
        >
          <div className="space-y-2 p-3">
            <div
              role="group"
              aria-label={m.org_dashboard_view_tabs_aria_label()}
              className="w-full"
            >
              <SegmentedTabs
                fill
                items={VIEW_ITEMS}
                value={view}
                onValueChange={onViewChange}
              />
            </div>
            {view === "list" && (
              <OptionPicker
                label={m.tickets_view_options_grouping()}
                value={options.grouping}
                onValueChange={options.setGrouping}
                displayValue={
                  GROUPING_OPTIONS.find(
                    (option) => option.key === options.grouping
                  )?.label ?? options.grouping
                }
                items={GROUPING_OPTIONS.map((option) => ({
                  value: option.key,
                  textValue: option.label,
                  label: (
                    <>
                      <option.icon className="size-4" strokeWidth={1.75} />
                      {option.label}
                    </>
                  )
                }))}
              />
            )}
            <label
              className="flex min-h-8 items-center justify-between gap-3 text-body text-muted-foreground"
              onPointerEnter={onWarmFinished}
              onFocus={onWarmFinished}
            >
              {m.org_dashboard_view_options_finished()}
              <Switch
                checked={options.finished}
                onCheckedChange={options.setFinished}
              />
            </label>
            <section className="space-y-2 border-t border-border/60 pt-3">
              <h3 className="flex min-h-7 items-center text-body text-muted-foreground">
                {m.tickets_view_options_display_properties()}
              </h3>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={options.project}
                  onClick={() => options.setProject(!options.project)}
                >
                  {m.org_dashboard_view_options_project()}
                </Button>
                {OFFERED.map((property) => (
                  <Button
                    key={property}
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={options.properties.shows(property)}
                    onClick={() => options.properties.toggle(property)}
                  >
                    {PROPERTY_LABELS[property]()}
                  </Button>
                ))}
              </div>
            </section>
          </div>
          <PopoverFooter show={changed}>
            <Button variant="ghost" size="sm" onClick={options.reset}>
              {m.tickets_view_options_reset()}
            </Button>
          </PopoverFooter>
        </PopoverContent>
      </Popover>
    </div>
  )
}

function SearchField({
  q,
  onSearch
}: Readonly<{ q: string; onSearch: (q: string | undefined) => void }>) {
  const search = useTicketSearch(q === "" ? undefined : q, onSearch)
  const ref = useRef<HTMLInputElement>(null)
  useGlobalShortcut(appHotkeys["tickets.search"], ref)
  return (
    <InputGroup className="min-w-0 flex-1 basis-55">
      <InputGroupAddon>
        <Search className="size-4" strokeWidth={1.75} />
      </InputGroupAddon>
      <InputGroupInput
        ref={ref}
        value={search.draft}
        onChange={(event) => search.change(event.target.value)}
        onBlur={search.flush}
        placeholder={m.tickets_search_placeholder()}
        aria-label={m.tickets_search_aria_label()}
        aria-keyshortcuts={appHotkeys["tickets.search"].defaultHotkey}
      />
      {search.draft ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={search.clear}
          aria-label={m.tickets_search_clear_aria_label()}
          className="shrink-0"
        >
          <X strokeWidth={1.75} />
        </Button>
      ) : (
        <KbdShortcut
          keys={appHotkeys["tickets.search"].defaultHotkey}
          keyLabels={keyLabels()}
          aria-hidden
        />
      )}
    </InputGroup>
  )
}
