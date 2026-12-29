import type {
  AssigneeFilter,
  DueFilterValue,
  EstimateFilterValue,
  GroupIdFilter,
  ParentFilter,
  TagName,
  TicketFilter,
  TypeFilter
} from "@pp/shared"

import { toggled } from "./ticketFilters"

export type FilterChoice =
  | Readonly<{ dimension: "blocked" }>
  | Readonly<{ dimension: "flagged" }>
  | Readonly<{ dimension: "archived" }>
  | Readonly<{ dimension: "type"; value: TypeFilter }>
  | Readonly<{ dimension: "assignee"; value: AssigneeFilter }>
  | Readonly<{ dimension: "sprint"; value: GroupIdFilter }>
  | Readonly<{ dimension: "epic"; value: ParentFilter }>
  | Readonly<{ dimension: "estimate"; value: EstimateFilterValue }>
  | Readonly<{ dimension: "due"; value: DueFilterValue }>
  | Readonly<{ dimension: "tags"; value: TagName }>

export type FilterChoiceDimension = FilterChoice["dimension"]

export type ValueFilterDimension = Extract<
  FilterChoice,
  Readonly<{ value: unknown }>
>["dimension"]

export const isChosen = (filter: TicketFilter, choice: FilterChoice) => {
  switch (choice.dimension) {
    case "blocked":
      return filter.blocked === true
    case "flagged":
      return filter.flagged === true
    case "archived":
      return filter.archived === true
    case "type":
      return filter.type?.includes(choice.value) === true
    case "assignee":
      return filter.assignee?.includes(choice.value) === true
    case "sprint":
      return filter.groupId?.includes(choice.value) === true
    case "epic":
      return filter.parent?.includes(choice.value) === true
    case "estimate":
      return filter.estimate?.includes(choice.value) === true
    case "due":
      return filter.due?.includes(choice.value) === true
    case "tags":
      return filter.tags?.includes(choice.value) === true
    default:
      return choice satisfies never
  }
}

export const toggleChoice = (filter: TicketFilter, choice: FilterChoice) => {
  switch (choice.dimension) {
    case "blocked":
      return { blocked: filter.blocked === true ? undefined : true }
    case "flagged":
      return { flagged: filter.flagged === true ? undefined : true }
    case "archived":
      return { archived: filter.archived === true ? undefined : true }
    case "type":
      return { type: toggled(filter.type, choice.value) }
    case "assignee":
      return { assignee: toggled(filter.assignee, choice.value) }
    case "sprint":
      return { groupId: toggled(filter.groupId, choice.value) }
    case "epic":
      return { parent: toggled(filter.parent, choice.value) }
    case "estimate":
      return { estimate: toggled(filter.estimate, choice.value) }
    case "due":
      return { due: toggled(filter.due, choice.value) }
    case "tags":
      return { tags: toggled(filter.tags, choice.value) }
    default:
      return choice satisfies never
  }
}

export const isValueDimension = (
  dimension: FilterChoiceDimension
): dimension is ValueFilterDimension =>
  dimension !== "blocked" && dimension !== "flagged" && dimension !== "archived"
