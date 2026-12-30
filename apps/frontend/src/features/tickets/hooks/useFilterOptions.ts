import { useAtomValue } from "@effect/atom-react"
import { DueFilterValue, type TicketFilter } from "@pp/shared"
import { blockIconComponent } from "@pp/ui/editor/blocks/block-icons"
import {
  Archive,
  CalendarDays,
  Flag,
  Gauge,
  Layers,
  OctagonMinus,
  Shapes,
  Tag,
  Timer,
  UserMinus,
  UserRound
} from "@pp/ui/icons"
import type { IconComponent } from "@pp/ui/lib/icon"
import * as DateTime from "effect/DateTime"
import * as Result from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"

import { currentUserId } from "@/features/auth/atoms/auth"
import {
  useProject,
  useProjectRoute
} from "@/features/projects/hooks/useProject"
import {
  sprintList,
  sprintListRequest
} from "@/features/sprints/atoms/sprintList"
import { tagsFor, tagsRequest } from "@/features/tags/atoms/tags"
import { epicsRequest, projectEpics } from "@/features/tickets/atoms/epics"
import type { FilterDimension } from "@/features/tickets/components/ticket-list/toolbar/model"
import { NoTypeIcon } from "@/features/tickets/components/TypeGlyph"
import { useTicketTypes } from "@/features/tickets/hooks/useTicketTypes"
import { DUE_FILTER_LABELS } from "@/features/tickets/lib/dueDate"
import {
  estimateFilterLabel,
  estimateFilterValues
} from "@/features/tickets/lib/estimateMeta"
import {
  isChosen,
  type FilterChoice,
  type FilterChoiceDimension
} from "@/features/tickets/lib/filterChoices"
import { filterableSprints } from "@/features/tickets/lib/ticketFilters"
import { typeName, typeOptions } from "@/features/tickets/lib/ticketTypes"
import { m } from "@/paraglide/messages"

export type FilterOption = Readonly<{
  key: string
  choice: FilterChoice
  label: string
  icon: IconComponent
  chosen: boolean
}>

export const FILTER_DIMENSION_META: Readonly<
  Record<
    FilterChoiceDimension,
    Readonly<{ label: () => string; icon: IconComponent }>
  >
> = {
  blocked: { label: m.tickets_filters_blocked, icon: OctagonMinus },
  flagged: { label: m.tickets_filters_flagged, icon: Flag },
  archived: { label: m.tickets_filters_section_archived, icon: Archive },
  type: { label: m.tickets_filters_section_type, icon: Shapes },
  assignee: { label: m.tickets_filters_section_assignee, icon: UserRound },
  sprint: { label: m.tickets_filters_section_sprint, icon: Timer },
  epic: { label: m.tickets_filters_section_epic, icon: Layers },
  estimate: { label: m.tickets_filters_section_estimate, icon: Gauge },
  due: { label: m.tickets_view_options_property_due, icon: CalendarDays },
  tags: { label: m.tickets_filters_section_tags, icon: Tag }
}

type Draft = Omit<FilterOption, "key" | "chosen">

const idleEpics = Atom.make<Atom.Type<ReturnType<typeof projectEpics>>>(
  Result.initial()
)

export function useFilterOptions(
  dimensions: ReadonlyArray<FilterDimension>,
  filter: TicketFilter,
  loadEpics: boolean
) {
  const { orgSlug, slug } = useProjectRoute()
  const project = useProject()
  const viewerId = useAtomValue(currentUserId)
  const tagsResult = useAtomValue(tagsFor(tagsRequest(orgSlug, slug)))
  const sprintsResult = useAtomValue(
    sprintList(sprintListRequest(orgSlug, slug))
  )
  const epicsResult = useAtomValue(
    loadEpics ? projectEpics(epicsRequest(orgSlug, slug)) : idleEpics
  )
  const types = useTicketTypes(orgSlug, slug)
  const tags = Result.isSuccess(tagsResult) ? tagsResult.value : []
  const sprints = Result.isSuccess(sprintsResult)
    ? filterableSprints(
        sprintsResult.value,
        DateTime.toDate(DateTime.nowUnsafe())
      )
    : []
  const epics = Result.isSuccess(epicsResult) ? epicsResult.value : []

  const drafts = (dimension: FilterDimension) => {
    switch (dimension) {
      case "blocked":
        return [
          {
            choice: { dimension },
            label: m.tickets_filters_blocked_only(),
            icon: OctagonMinus
          }
        ] satisfies ReadonlyArray<Draft>
      case "flagged":
        return [
          {
            choice: { dimension },
            label: m.tickets_filters_flagged_only(),
            icon: Flag
          }
        ] satisfies ReadonlyArray<Draft>
      case "archived":
        return [
          {
            choice: { dimension },
            label: m.tickets_filters_archived_show(),
            icon: Archive
          }
        ] satisfies ReadonlyArray<Draft>
      case "type":
        return typeOptions(types).map((option) => ({
          choice: { dimension, value: option.value },
          label: typeName(option.type),
          icon:
            option.type === null
              ? NoTypeIcon
              : blockIconComponent(option.type.icon)
        })) satisfies ReadonlyArray<Draft>
      case "assignee":
        return [
          ...(viewerId
            ? [
                {
                  choice: { dimension, value: "mine" },
                  label: m.tickets_filters_assignee_mine(),
                  icon: UserRound
                } satisfies Draft
              ]
            : []),
          {
            choice: { dimension, value: "unassigned" },
            label: m.tickets_filters_assignee_unassigned(),
            icon: UserMinus
          },
          ...project.members.map((member) => ({
            choice: { dimension, value: member.id },
            label: member.name,
            icon: UserRound
          }))
        ] satisfies ReadonlyArray<Draft>
      case "sprint":
        return [
          {
            choice: { dimension, value: "ungrouped" },
            label: m.tickets_filters_sprint_none(),
            icon: Timer
          },
          ...sprints.map((sprint) => ({
            choice: { dimension, value: sprint.id },
            label: sprint.name,
            icon: Timer
          }))
        ] satisfies ReadonlyArray<Draft>
      case "epic":
        return [
          {
            choice: { dimension, value: "none" },
            label: m.tickets_filters_epic_none(),
            icon: Layers
          },
          ...epics.map((epic) => ({
            choice: { dimension, value: epic.id },
            label: epic.title,
            icon: Layers
          }))
        ] satisfies ReadonlyArray<Draft>
      case "estimate":
        return estimateFilterValues(project.estimation).map((value) => ({
          choice: { dimension, value },
          label: estimateFilterLabel(value),
          icon: Gauge
        })) satisfies ReadonlyArray<Draft>
      case "due":
        return DueFilterValue.literals.map((value) => ({
          choice: { dimension, value },
          label: DUE_FILTER_LABELS[value](),
          icon: CalendarDays
        })) satisfies ReadonlyArray<Draft>
      case "tags":
        return tags.map((tag) => ({
          choice: { dimension, value: tag.name },
          label: tag.name,
          icon: Tag
        })) satisfies ReadonlyArray<Draft>
      default:
        return dimension satisfies never
    }
  }

  return dimensions.flatMap((dimension) =>
    drafts(dimension).map(({ choice, label, icon }) => ({
      key: `${choice.dimension}:${"value" in choice ? choice.value : ""}`,
      choice,
      label,
      icon,
      chosen: isChosen(filter, choice)
    }))
  )
}
