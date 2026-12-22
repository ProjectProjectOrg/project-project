import type { GroupId, TicketFilter, TicketListQuery } from "@pp/shared"

export type FilterDimension =
  | "type"
  | "assignee"
  | "tags"
  | "sprint"
  | "epic"
  | "estimate"
  | "due"
  | "archived"
  | "blocked"
  | "flagged"

const FILTER_KEYS: Readonly<Record<FilterDimension, keyof TicketFilter>> = {
  type: "type",
  assignee: "assignee",
  tags: "tags",
  sprint: "groupId",
  epic: "parent",
  estimate: "estimate",
  due: "due",
  archived: "archived",
  blocked: "blocked",
  flagged: "flagged"
}

export function activeFilterCount(
  filter: TicketFilter | undefined,
  dimensions: ReadonlyArray<FilterDimension>
) {
  return dimensions.filter((dimension) => {
    const value = filter?.[FILTER_KEYS[dimension]]
    return Array.isArray(value) ? value.length > 0 : value === true
  }).length
}

export const queryHasActiveFilter = ({
  sort: _sort,
  cursor: _cursor,
  subTickets: _subTickets,
  excludeType: _excludeType,
  ...filters
}: TicketListQuery) =>
  Object.values(filters).some(
    (value) =>
      value !== undefined &&
      value !== "" &&
      !(Array.isArray(value) && value.length === 0)
  )

export function clearedFilters(dimensions: ReadonlyArray<FilterDimension>) {
  return Object.fromEntries(
    dimensions.map((dimension) => [FILTER_KEYS[dimension], undefined])
  )
}

// The filters a ticket list offers: a sprint's list has no sprint filter,
// and its board no archived one either.
export function filtersFor(
  groupId: GroupId | null,
  isBoard: boolean,
  hasEstimates: boolean
) {
  const scopeFilters: ReadonlyArray<FilterDimension> = groupId
    ? isBoard
      ? ["flagged", "blocked", "type", "assignee", "epic", "due", "tags"]
      : [
          "flagged",
          "blocked",
          "archived",
          "type",
          "assignee",
          "epic",
          "due",
          "tags"
        ]
    : [
        "flagged",
        "blocked",
        "archived",
        "type",
        "assignee",
        "sprint",
        "epic",
        "due",
        "tags"
      ]
  return !hasEstimates
    ? scopeFilters
    : ([...scopeFilters, "estimate"] satisfies ReadonlyArray<FilterDimension>)
}
