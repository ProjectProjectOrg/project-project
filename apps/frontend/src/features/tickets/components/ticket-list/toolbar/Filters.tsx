import { useAtomValue } from "@effect/atom-react"
import {
  DueFilterValue,
  sprintState,
  type AssigneeFilter,
  type EstimationMode,
  type TicketFilter,
  type Member
} from "@pp/shared"
import {
  DropdownMenuCheckboxItem,
  DropdownMenuEmpty,
  DropdownMenuInput,
  DropdownMenuItem,
  DropdownMenuList,
  DropdownMenuSeparator
} from "@pp/ui/dropdown-menu"
import {
  Archive,
  CalendarDays,
  CircleDot,
  Flag,
  Gauge,
  Layers,
  OctagonMinus,
  Shapes,
  Tag,
  Timer,
  UserRound
} from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { MemberAvatar } from "@pp/ui/member-avatar"
import { menuItemMetaClass } from "@pp/ui/menu-styles"
import * as DateTime from "effect/DateTime"
import * as Result from "effect/reactivity/AsyncResult"
import { useMemo } from "react"

import { currentUserId } from "@/features/auth/atoms/auth"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  sprintList,
  sprintListRequest
} from "@/features/sprints/atoms/sprintList"
import { boardStatusesFor } from "@/features/sprints/lib/boardUtils"
import { SPRINT_STATE_META } from "@/features/sprints/lib/sprintPresentation"
import { tagsFor, tagsRequest } from "@/features/tags/atoms/tags"
import { TagMenuItem } from "@/features/tags/components/TagMenuItem"
import { epicsRequest, projectEpics } from "@/features/tickets/atoms/epics"
import { TypeGlyph } from "@/features/tickets/components/TypeGlyph"
import { useTicketTypes } from "@/features/tickets/hooks/useTicketTypes"
import { DUE_FILTER_LABELS } from "@/features/tickets/lib/dueDate"
import {
  estimateFilterLabel,
  estimateFilterValues
} from "@/features/tickets/lib/estimateMeta"
import {
  filterableSprints,
  toggled
} from "@/features/tickets/lib/ticketFilters"
import {
  statusLabelFor,
  statusMetaFor
} from "@/features/tickets/lib/ticketMeta"
import { typeName, typeOptions } from "@/features/tickets/lib/ticketTypes"
import { m } from "@/paraglide/messages"

import { useTicketToolbar } from "./context"
import {
  CheckboxOptions,
  ClearFiltersItem,
  FilterMenu,
  FilterSubmenu,
  filterText,
  StaleOptions,
  type CheckOption
} from "./FilterMenu"
import {
  activeFilterCount as countActiveFilters,
  clearedFilters,
  type FilterDimension
} from "./model"
import { sortTagsByColor } from "./tagOrder"

const TOGGLES: ReadonlySet<FilterDimension> = new Set([
  "archived",
  "blocked",
  "flagged"
])

export function Filters() {
  const {
    query,
    patchFilter: onChange,
    filters,
    boardScope,
    searchActive: compact
  } = useTicketToolbar()
  const value = query
  const showStatus = !boardScope
  const activeFilterCount =
    countActiveFilters(value, filters) +
    (showStatus && value.status?.length ? 1 : 0)
  const clearFilters = () =>
    onChange({
      ...clearedFilters(filters),
      status: showStatus ? undefined : value.status
    })
  return (
    <FilterMenu
      count={activeFilterCount}
      compact={compact}
      onClear={clearFilters}
    >
      <FilterChoices
        active={activeFilterCount > 0}
        clearFilters={clearFilters}
      />
    </FilterMenu>
  )
}

function FilterStatus({
  value,
  onChange,
  counts
}: Readonly<{
  value: TicketFilter["status"]
  onChange: (value: TicketFilter["status"]) => void
  counts: Record<string, number> | null
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const result = useAtomValue(statusesFor(statusesRequest(orgSlug, slug)))
  const statuses = Result.isSuccess(result) ? result.value : []
  return (
    <FilterSubmenu
      icon={CircleDot}
      label={m.tickets_filters_section_status()}
      className="w-52"
    >
      <CheckboxOptions
        selected={value}
        onChange={onChange}
        loaded={Result.isSuccess(result)}
        options={boardStatusesFor(statuses).map((status) => {
          const meta = statusMetaFor(status, statuses)
          const SIcon = meta.icon
          const label = statusLabelFor(status, statuses)
          return {
            value: status,
            label,
            content: (
              <>
                <SIcon
                  className={cn("size-4", meta.className)}
                  style={meta.color ? { color: meta.color } : undefined}
                  strokeWidth={1.75}
                />
                {filterText(label)}
                {counts && (
                  <span data-menu-meta className={menuItemMetaClass}>
                    {counts[status] ?? 0}
                  </span>
                )}
              </>
            )
          }
        })}
      />
    </FilterSubmenu>
  )
}

function FilterType({
  value,
  onChange
}: Readonly<{
  value: TicketFilter["type"]
  onChange: (value: TicketFilter["type"]) => void
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const types = useTicketTypes(orgSlug, slug)
  return (
    <FilterSubmenu icon={Shapes} label={m.tickets_filters_section_type()}>
      <CheckboxOptions
        selected={value}
        onChange={onChange}
        options={typeOptions(types).map((option) => {
          const label = typeName(option.type)
          return {
            value: option.value,
            label,
            content: (
              <>
                <TypeGlyph type={option.type} />
                {filterText(label)}
              </>
            )
          }
        })}
      />
    </FilterSubmenu>
  )
}

function FilterAssignee({
  value,
  onChange,
  members
}: Readonly<{
  value: TicketFilter["assignee"]
  onChange: (value: TicketFilter["assignee"]) => void
  members: ReadonlyArray<Member>
}>) {
  const viewerId = useAtomValue(currentUserId)
  const options: ReadonlyArray<CheckOption<AssigneeFilter>> = [
    ...(viewerId
      ? [
          {
            value: "mine" as const,
            label: m.tickets_filters_assignee_mine(),
            content: (
              <>
                <UserRound className="size-4" strokeWidth={1.75} />
                {filterText(m.tickets_filters_assignee_mine())}
              </>
            )
          }
        ]
      : []),
    {
      value: "unassigned",
      label: m.tickets_filters_assignee_unassigned(),
      content: filterText(m.tickets_filters_assignee_unassigned()),
      separated: members.length > 0
    },
    ...members.map((member) => ({
      value: member.id,
      label: member.username
        ? `${member.name} ${member.username}`
        : member.name,
      content: (
        <>
          <MemberAvatar member={member} size={20} />
          {filterText(member.name)}
        </>
      )
    }))
  ]
  return (
    <FilterSubmenu
      icon={UserRound}
      label={m.tickets_filters_section_assignee()}
      filterable
      className="w-56"
    >
      <DropdownMenuInput
        placeholder={m.tickets_assignee_search_placeholder()}
        aria-label={m.tickets_assignee_search_placeholder()}
      />
      <DropdownMenuList className="max-h-72 overflow-y-auto">
        <CheckboxOptions
          selected={value}
          onChange={onChange}
          options={options}
        />
      </DropdownMenuList>
      <DropdownMenuEmpty>{m.tickets_assignee_search_empty()}</DropdownMenuEmpty>
    </FilterSubmenu>
  )
}

function FilterEstimate({
  value,
  onChange,
  estimation
}: Readonly<{
  value: TicketFilter["estimate"]
  onChange: (value: TicketFilter["estimate"]) => void
  estimation: EstimationMode
}>) {
  const options = estimateFilterValues(estimation)
  if (options.length === 0) return null
  return (
    <FilterSubmenu icon={Gauge} label={m.tickets_filters_section_estimate()}>
      <CheckboxOptions
        selected={value}
        onChange={onChange}
        options={options.map((option) => ({
          value: option,
          label: estimateFilterLabel(option),
          content: filterText(estimateFilterLabel(option))
        }))}
      />
    </FilterSubmenu>
  )
}

function FilterDue({
  value,
  onChange
}: Readonly<{
  value: TicketFilter["due"]
  onChange: (value: TicketFilter["due"]) => void
}>) {
  return (
    <FilterSubmenu
      icon={CalendarDays}
      label={m.tickets_view_options_property_due()}
    >
      <CheckboxOptions
        selected={value}
        onChange={onChange}
        options={DueFilterValue.literals.map((option) => {
          const label = DUE_FILTER_LABELS[option]()
          return { value: option, label, content: filterText(label) }
        })}
      />
    </FilterSubmenu>
  )
}

function FilterSprint({
  value,
  onChange
}: Readonly<{
  value: TicketFilter["groupId"]
  onChange: (value: TicketFilter["groupId"]) => void
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const sprintsList = useAtomValue(sprintList(sprintListRequest(orgSlug, slug)))
  const allSprints = Result.isSuccess(sprintsList) ? sprintsList.value : []
  const now = DateTime.toDate(DateTime.nowUnsafe())
  const sprintOptions = filterableSprints(allSprints, now)
  return (
    <FilterSubmenu
      icon={Timer}
      label={m.tickets_filters_section_sprint()}
      className="w-56"
    >
      <CheckboxOptions
        selected={value}
        onChange={onChange}
        loaded={Result.isSuccess(sprintsList)}
        known={allSprints.map((sprint) => sprint.id)}
        options={[
          {
            value: "ungrouped",
            label: m.tickets_filters_sprint_none(),
            content: filterText(m.tickets_filters_sprint_none()),
            separated: sprintOptions.length > 0
          },
          ...sprintOptions.map((sprint) => {
            const meta = SPRINT_STATE_META[sprintState(sprint, now)]
            const SIcon = meta.icon
            return {
              value: sprint.id,
              label: sprint.name,
              content: (
                <>
                  <SIcon
                    className={cn("size-4", meta.className)}
                    strokeWidth={1.75}
                  />
                  {filterText(sprint.name)}
                </>
              )
            }
          })
        ]}
      />
    </FilterSubmenu>
  )
}

function FilterEpic({
  value,
  onChange
}: Readonly<{
  value: TicketFilter["parent"]
  onChange: (value: TicketFilter["parent"]) => void
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const result = useAtomValue(projectEpics(epicsRequest(orgSlug, slug)))
  const epics = Result.isSuccess(result) ? result.value : []
  return (
    <FilterSubmenu
      icon={Layers}
      label={m.tickets_filters_section_epic()}
      filterable
      className="w-64"
    >
      <DropdownMenuInput
        placeholder={m.tickets_filters_epic_search_placeholder()}
        aria-label={m.tickets_filters_epic_search_placeholder()}
      />
      <DropdownMenuList className="max-h-72 overflow-y-auto">
        <CheckboxOptions
          selected={value}
          onChange={onChange}
          loaded={Result.isSuccess(result)}
          options={[
            {
              value: "none",
              label: m.tickets_filters_epic_none(),
              content: filterText(m.tickets_filters_epic_none()),
              separated: epics.length > 0
            },
            ...epics.map((epic) => ({
              value: epic.id,
              label: `${epic.id} ${epic.title}`,
              content: filterText(epic.title)
            }))
          ]}
        />
      </DropdownMenuList>
      <DropdownMenuEmpty>
        {m.tickets_filters_epic_search_empty()}
      </DropdownMenuEmpty>
    </FilterSubmenu>
  )
}

function FilterTags({
  value,
  onChange
}: Readonly<{
  value: TicketFilter["tags"]
  onChange: (value: TicketFilter["tags"]) => void
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const tags = useAtomValue(tagsFor(tagsRequest(orgSlug, slug)))
  const tagList = useMemo(
    () => (Result.isSuccess(tags) ? sortTagsByColor(tags.value) : []),
    [tags]
  )
  const known = new Set(tagList.map((tag) => tag.name))
  const stale = Result.isSuccess(tags)
    ? (value ?? []).filter((name) => !known.has(name))
    : []
  if (tagList.length === 0 && stale.length === 0) return null
  const selected = new Set(value)
  return (
    <FilterSubmenu
      icon={Tag}
      label={m.tickets_filters_section_tags()}
      filterable
      className="w-56"
    >
      <DropdownMenuInput
        placeholder={m.tickets_filters_tags_search_placeholder()}
        aria-label={m.tickets_filters_tags_search_placeholder()}
      />
      <DropdownMenuList className="max-h-72 overflow-y-auto">
        <StaleOptions
          values={stale}
          onRemove={(name) => onChange(toggled(value, name))}
        />
        {tagList.map((tag) => (
          <TagMenuItem
            key={tag.name}
            tag={tag}
            checked={selected.has(tag.name)}
            onToggle={() => onChange(toggled(value, tag.name))}
          />
        ))}
      </DropdownMenuList>
      <DropdownMenuEmpty>{m.tickets_command_tags_empty()}</DropdownMenuEmpty>
    </FilterSubmenu>
  )
}

function FilterChoices({
  active,
  clearFilters
}: Readonly<{ active: boolean; clearFilters: () => void }>) {
  const {
    query: value,
    patchFilter: onChange,
    filters,
    counts,
    members,
    estimation,
    boardScope,
    saveActions = [],
    discardViewChanges
  } = useTicketToolbar()
  const viewActions =
    discardViewChanges === undefined
      ? saveActions
      : [discardViewChanges, ...saveActions]
  const showStatus = !boardScope
  const hasToggles = filters.some((dimension) => TOGGLES.has(dimension))
  const hasSubmenus =
    showStatus || filters.some((dimension) => !TOGGLES.has(dimension))

  return (
    <>
      {showStatus && (
        <FilterStatus
          value={value.status}
          onChange={(status) => onChange({ status })}
          counts={counts}
        />
      )}
      {filters.includes("type") && (
        <FilterType
          value={value.type}
          onChange={(type) => onChange({ type })}
        />
      )}
      {filters.includes("assignee") && (
        <FilterAssignee
          value={value.assignee}
          onChange={(assignee) => onChange({ assignee })}
          members={members}
        />
      )}
      {filters.includes("sprint") && (
        <FilterSprint
          value={value.groupId}
          onChange={(groupId) => onChange({ groupId })}
        />
      )}
      {filters.includes("epic") && (
        <FilterEpic
          value={value.parent}
          onChange={(parent) => onChange({ parent })}
        />
      )}
      {filters.includes("estimate") && (
        <FilterEstimate
          value={value.estimate}
          onChange={(estimate) => onChange({ estimate })}
          estimation={estimation}
        />
      )}
      {filters.includes("due") && (
        <FilterDue value={value.due} onChange={(due) => onChange({ due })} />
      )}
      {filters.includes("tags") && (
        <FilterTags
          value={value.tags}
          onChange={(tags) => onChange({ tags })}
        />
      )}
      {hasSubmenus && hasToggles && <DropdownMenuSeparator />}
      {filters.includes("blocked") && (
        <DropdownMenuCheckboxItem
          checked={value.blocked === true}
          onCheckedChange={(on) => onChange({ blocked: on ? true : undefined })}
        >
          <OctagonMinus className="size-4" strokeWidth={1.75} />
          {m.tickets_filters_blocked_only()}
        </DropdownMenuCheckboxItem>
      )}
      {filters.includes("flagged") && (
        <DropdownMenuCheckboxItem
          checked={value.flagged === true}
          onCheckedChange={(on) => onChange({ flagged: on ? true : undefined })}
        >
          <Flag className="size-4" strokeWidth={1.75} />
          {m.tickets_filters_flagged_only()}
        </DropdownMenuCheckboxItem>
      )}
      {filters.includes("archived") && (
        <DropdownMenuCheckboxItem
          checked={value.archived === true}
          onCheckedChange={(on) =>
            onChange({ archived: on ? true : undefined })
          }
        >
          <Archive className="size-4" strokeWidth={1.75} />
          {m.tickets_filters_archived_show()}
        </DropdownMenuCheckboxItem>
      )}
      {active && <ClearFiltersItem onClear={clearFilters} />}
      {viewActions.length > 0 && <DropdownMenuSeparator />}
      {viewActions.map(({ label, icon: Icon, run }) => (
        <DropdownMenuItem key={label} onClick={run} className="cursor-pointer">
          <Icon className="size-4" strokeWidth={1.75} />
          {label}
        </DropdownMenuItem>
      ))}
    </>
  )
}
