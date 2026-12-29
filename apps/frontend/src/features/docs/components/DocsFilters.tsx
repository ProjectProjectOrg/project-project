import type { DocSpaceRef, DocSpaceSummary } from "@pp/shared"
import {
  DropdownMenuCheckboxItem,
  DropdownMenuEmpty,
  DropdownMenuInput,
  DropdownMenuList,
  DropdownMenuRadioGroup
} from "@pp/ui/dropdown-menu"
import {
  Building2,
  CalendarDays,
  FileText,
  FolderKanban,
  LayoutGrid,
  Pin,
  UserRound,
  type IconType
} from "@pp/ui/icons"

import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import {
  docsFilterCount,
  type DocsFilter,
  type UpdatedWithin
} from "@/features/docs/lib/docsFilter"
import type { DocsView } from "@/features/docs/lib/docsView"
import {
  CheckboxOptions,
  ClearFiltersItem,
  FilterMenu,
  FilterSubmenu,
  filterText
} from "@/features/tickets/components/ticket-list/toolbar/FilterMenu"
import { m } from "@/paraglide/messages"

const SPACES: ReadonlyArray<
  Readonly<{
    kind: DocSpaceRef["kind"]
    icon: IconType
    label: () => string
  }>
> = [
  {
    kind: "personal",
    icon: UserRound,
    label: m.project_docs_place_personal
  },
  { kind: "general", icon: Building2, label: m.project_docs_place_general },
  { kind: "project", icon: LayoutGrid, label: m.project_docs_place_projects }
]

const UPDATED: ReadonlyArray<
  Readonly<{ value: UpdatedWithin; label: () => string }>
> = [
  { value: "today", label: m.project_docs_filter_updated_today },
  { value: "last7", label: m.project_docs_filter_updated_last_7 },
  { value: "last30", label: m.project_docs_filter_updated_last_30 }
]

type FilterProps = Readonly<{
  filter: DocsFilter
  onChange: (filter: DocsFilter) => void
}>

export function DocsFilters({
  orgSlug,
  view,
  spaces,
  filter,
  onChange
}: FilterProps &
  Readonly<{
    orgSlug: string
    view: DocsView
    spaces: ReadonlyArray<DocSpaceSummary>
  }>) {
  const count = docsFilterCount(filter)
  const clear = () => onChange({})
  const personal = view.kind === "space" && view.space.kind === "personal"
  return (
    <FilterMenu count={count} onClear={clear}>
      {view.kind === "home" ? (
        <SpaceFilter spaces={spaces} filter={filter} onChange={onChange} />
      ) : null}
      {view.kind === "space" ? null : (
        <ProjectFilter
          orgSlug={orgSlug}
          spaces={spaces}
          filter={filter}
          onChange={onChange}
        />
      )}
      <FilterSubmenu
        icon={CalendarDays}
        label={m.project_docs_filter_updated()}
      >
        <DropdownMenuRadioGroup
          value={filter.updated ?? "any"}
          onValueChange={(updated) =>
            onChange({
              ...filter,
              updated: updated === "any" ? undefined : updated
            })
          }
          items={[
            {
              value: "any",
              label: m.project_docs_filter_updated_any(),
              separated: true
            },
            ...UPDATED.map(({ value, label }) => ({ value, label: label() }))
          ]}
        />
      </FilterSubmenu>
      {personal ? null : (
        <DropdownMenuCheckboxItem
          checked={filter.pinned === true}
          onCheckedChange={(on) =>
            onChange({ ...filter, pinned: on ? true : undefined })
          }
        >
          <Pin className="size-4" strokeWidth={1.75} />
          {m.project_docs_filter_pinned()}
        </DropdownMenuCheckboxItem>
      )}
      {count > 0 ? <ClearFiltersItem onClear={clear} /> : null}
    </FilterMenu>
  )
}

function SpaceFilter({
  spaces,
  filter,
  onChange
}: FilterProps & Readonly<{ spaces: ReadonlyArray<DocSpaceSummary> }>) {
  const offered = SPACES.filter(({ kind }) =>
    spaces.some((space) => space.kind === kind)
  )
  if (offered.length < 2) return null
  return (
    <FilterSubmenu icon={FileText} label={m.project_docs_filter_space()}>
      <CheckboxOptions
        selected={filter.spaces}
        onChange={(next) => onChange({ ...filter, spaces: next })}
        options={offered.map(({ kind, icon: Icon, label }) => ({
          value: kind,
          label: label(),
          content: (
            <>
              <Icon className="size-4" strokeWidth={1.75} />
              {filterText(label())}
            </>
          )
        }))}
      />
    </FilterSubmenu>
  )
}

function ProjectFilter({
  orgSlug,
  spaces,
  filter,
  onChange
}: FilterProps &
  Readonly<{ orgSlug: string; spaces: ReadonlyArray<DocSpaceSummary> }>) {
  const spaceView = useSpaceView(orgSlug)
  const options = spaces.flatMap((space) => {
    if (space.kind !== "project") return []
    const { mark, label } = spaceView(space)
    return [
      {
        value: space.projectSlug,
        label,
        content: (
          <>
            {mark}
            {filterText(label)}
          </>
        )
      }
    ]
  })
  if (options.length === 0) return null
  return (
    <FilterSubmenu
      icon={FolderKanban}
      label={m.project_docs_filter_project()}
      filterable
      className="w-56"
    >
      <DropdownMenuInput
        placeholder={m.project_docs_filter_project_search()}
        aria-label={m.project_docs_filter_project_search()}
      />
      <DropdownMenuList className="max-h-72 overflow-y-auto">
        <CheckboxOptions<string>
          selected={filter.projects}
          onChange={(projects) => onChange({ ...filter, projects })}
          options={options}
        />
      </DropdownMenuList>
      <DropdownMenuEmpty>
        {m.project_docs_filter_project_none()}
      </DropdownMenuEmpty>
    </FilterSubmenu>
  )
}
