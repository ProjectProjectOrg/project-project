import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"

import { UserId } from "../auth/User"
import { EstimateFilterValue, EstimateSummary } from "../estimates/Estimate"
import { GroupId } from "../groups/Group"
import { NO_TYPE_FILTER, TypeKey } from "../library/LibraryKey"
import { Page } from "../pagination/Pagination"
import { Slug } from "../projects/Project"
import { TagName } from "../tags/Tag"
import { TicketId, TicketParent, TicketStatus } from "../tickets/Ticket"
import { Ticket, TicketDetail } from "../tickets/Ticket"
import { TicketActivityActor } from "../tickets/TicketActivity"

export const SortKey = Schema.Literals([
  "manual",
  "id",
  "created",
  "updated",
  "title",
  "priority",
  "estimate",
  "due"
])
export type SortKey = typeof SortKey.Type

export const SortDir = Schema.Literals(["asc", "desc"])
export type SortDir = typeof SortDir.Type

export const TicketSort = Schema.Struct({
  key: SortKey,
  dir: SortDir
})
export type TicketSort = typeof TicketSort.Type

export const DEFAULT_TICKET_SORT: TicketSort = {
  key: "manual",
  dir: "asc"
}

export const CHILD_TICKET_SORT: TicketSort = { key: "created", dir: "asc" }

export const NATURAL_SORT_DIR: Record<SortKey, SortDir> = {
  manual: "asc",
  id: "asc",
  created: "desc",
  updated: "desc",
  title: "asc",
  priority: "desc",
  estimate: "desc",
  due: "asc"
}

export const noDueSortValue = (dir: SortDir) => (dir === "asc" ? "none" : "0")

export const AssigneeFilter = Schema.Union([
  Schema.Literals(["mine", "unassigned"]),
  UserId
])
export type AssigneeFilter = typeof AssigneeFilter.Type

export const TypeFilter = Schema.Union([
  Schema.Literal(NO_TYPE_FILTER),
  TypeKey
])
export type TypeFilter = typeof TypeFilter.Type

export const GroupIdFilter = Schema.Union([
  Schema.Literal("ungrouped"),
  GroupId
])
export type GroupIdFilter = typeof GroupIdFilter.Type

export const ParentFilter = Schema.Union([Schema.Literal("none"), TicketId])
export type ParentFilter = typeof ParentFilter.Type

export const DueFilterValue = Schema.Literals([
  "overdue",
  "this_week",
  "next_week",
  "any",
  "none"
])
export type DueFilterValue = typeof DueFilterValue.Type

export const SubTicketsMode = Schema.Literals(["nested", "flat"])
export type SubTicketsMode = typeof SubTicketsMode.Type

const TicketFilterFields = {
  status: Schema.optional(Schema.Array(TicketStatus)).annotate({
    description: "Status slugs from `list_statuses`."
  }),
  type: Schema.optional(Schema.Array(TypeFilter)).annotate({
    description:
      "Type keys the project has (`list_types`), or `none` for tickets without a type."
  }),
  excludeType: Schema.optional(Schema.Array(TypeFilter)).annotate({
    description:
      "Type keys, or `none`, to leave out; every other ticket matches, also one whose type is hidden or no longer defined."
  }),
  assignee: Schema.optional(Schema.Array(AssigneeFilter)).annotate({
    description: "User ids, `mine` for yourself, or `unassigned`."
  }),
  tags: Schema.optional(Schema.Array(TagName)).annotate({
    description: "Tag names from `list_tags`."
  }),
  hasBranch: Schema.optional(Schema.Boolean).annotate({
    description: "Whether a branch is linked."
  }),
  hasPr: Schema.optional(Schema.Boolean).annotate({
    description: "Whether a pull request is linked."
  }),
  updatedAfter: Schema.optional(Schema.DateFromString).annotate({
    description: "Only tickets updated after this ISO 8601 timestamp."
  }),
  groupId: Schema.optional(Schema.Array(GroupIdFilter)).annotate({
    description:
      "Group ids, or `ungrouped` for tickets in no planned or active sprint (the backlog)."
  }),
  estimate: Schema.optional(Schema.Array(EstimateFilterValue)).annotate({
    description:
      "`none`, `any`, `stale` (estimated in a unit the project no longer uses) or t-shirt sizes."
  }),
  due: Schema.optional(Schema.Array(DueFilterValue)).annotate({
    description:
      "`overdue` (before today, not finished or archived), `this_week`, `next_week` (Monday to Sunday), `any` or `none`. Judged on today in your own time zone."
  }),
  parent: Schema.optional(Schema.Array(ParentFilter)).annotate({
    description: "Parent ticket ids, or `none` for tickets without one."
  }),
  subTickets: Schema.optional(SubTicketsMode).annotate({
    description:
      "`nested` leaves out a sub-ticket whose parent matches the same filters; `flat` (default) lists every match."
  }),
  archived: Schema.optional(Schema.Boolean).annotate({
    description:
      "`true` lists only archived tickets; they are left out otherwise."
  }),
  blocked: Schema.optional(Schema.Boolean).annotate({
    description:
      "`true` lists only tickets blocked by an unfinished, unarchived ticket; `false` only tickets that aren't."
  }),
  flagged: Schema.optional(Schema.Boolean).annotate({
    description:
      "`true` lists only flagged tickets; `false` only tickets that aren't."
  })
} as const

export const TicketFilter = Schema.Struct(TicketFilterFields)
export type TicketFilter = typeof TicketFilter.Type

export const TICKET_LIST_LIMIT = 50

export const TicketListQuery = TicketFilter.pipe(
  Schema.fieldsAssign({
    sort: TicketSort.annotate({
      description:
        "`{ key, dir }` with `key` one of `manual`, `id`, `created`, `updated`, `title`, `priority`, `estimate` or `due` and `dir` `asc` or `desc`. Tickets without a due date come last in both directions. The default is `manual`: the project's hand-ranked order, top first."
    }).pipe(
      Schema.withDecodingDefaultType(Effect.succeed(DEFAULT_TICKET_SORT))
    ),
    q: Schema.optional(Schema.String).annotate({
      description:
        "Text in the title, or the start of a ticket id or its number (not the body)."
    }),
    cursor: Schema.optional(Schema.String).annotate({
      description: "The `nextCursor` of the previous page."
    })
  })
)
export type TicketListQuery = typeof TicketListQuery.Type

export const TicketSection = Schema.Struct({
  status: TicketFilterFields.status,
  groupId: TicketFilterFields.groupId,
  parent: TicketFilterFields.parent,
  ticketParent: TicketFilterFields.parent
})
export type TicketSection = typeof TicketSection.Type

export const TicketPageQuery = TicketListQuery.pipe(
  Schema.fieldsAssign({ section: Schema.optional(TicketSection) })
)
export type TicketPageQuery = typeof TicketPageQuery.Type

export const TicketListRow = Schema.Struct({
  ticket: Ticket,
  orderKey: Schema.String
})
export type TicketListRow = typeof TicketListRow.Type

export const TicketListPage = Page(TicketListRow)
export type TicketListPage = typeof TicketListPage.Type

export const OrgTicketRow = Schema.Struct({
  projectSlug: Slug,
  ticket: Ticket
})
export type OrgTicketRow = typeof OrgTicketRow.Type

export const RecentTicketActivity = Schema.TaggedUnion({
  commented: { at: Schema.DateFromString },
  created: { at: Schema.DateFromString },
  assigned: {
    actor: Schema.optional(TicketActivityActor),
    at: Schema.optional(Schema.DateFromString)
  },
  status_changed: {
    actor: TicketActivityActor,
    at: Schema.DateFromString,
    from: TicketStatus,
    to: TicketStatus
  }
})
export type RecentTicketActivity = typeof RecentTicketActivity.Type

export const RecentTicketRow = Schema.Struct({
  ...OrgTicketRow.fields,
  activity: RecentTicketActivity
})
export type RecentTicketRow = typeof RecentTicketRow.Type

export const AssignedStatusCount = Schema.Struct({
  projectSlug: Slug,
  status: TicketStatus,
  count: Schema.Finite
})
export type AssignedStatusCount = typeof AssignedStatusCount.Type

export const OrgTicketPage = Schema.Struct({
  ...Page(OrgTicketRow).fields,
  total: Schema.Finite,
  statusCounts: Schema.Array(AssignedStatusCount)
})
export type OrgTicketPage = typeof OrgTicketPage.Type

export const ProjectTicketsPreview = Schema.Struct({
  projectSlug: Slug,
  total: Schema.Finite,
  tickets: Schema.Array(Ticket)
})
export type ProjectTicketsPreview = typeof ProjectTicketsPreview.Type

export const MY_TICKETS_PAGE_SIZE = TICKET_LIST_LIMIT
export const MY_TICKETS_PER_PROJECT = 5
export const MY_TICKETS_DONE_WINDOW_DAYS = 7
export const RECENT_TICKETS_LIMIT = 5

export const MyTicketsSearchQuery = Schema.Struct({
  q: Schema.optional(Schema.String),
  finished: Schema.optional(Schema.Literal("include")),
  due: Schema.optional(Schema.Literals(["soon", "rest"]))
})
export type MyTicketsSearchQuery = typeof MyTicketsSearchQuery.Type

export const MyTicketsQuery = MyTicketsSearchQuery.pipe(
  Schema.fieldsAssign({ cursor: Schema.optional(Schema.String) })
)
export type MyTicketsQuery = typeof MyTicketsQuery.Type

export const TicketOrderKeyQuery = Schema.Struct({
  sort: Schema.optional(TicketSort)
})
export type TicketOrderKeyQuery = typeof TicketOrderKeyQuery.Type

export const TicketUpdateResult = Schema.Struct({
  ticket: TicketDetail,
  orderKey: Schema.NullOr(Schema.String)
})
export type TicketUpdateResult = typeof TicketUpdateResult.Type

export const TicketCounts = Schema.Struct({
  total: Schema.Finite,
  byStatus: Schema.Record(TicketStatus, Schema.Finite)
})
export type TicketCounts = typeof TicketCounts.Type

export const TicketCountQuery = TicketFilter.pipe(
  Schema.fieldsAssign({ q: Schema.optional(Schema.String) })
)
export type TicketCountQuery = typeof TicketCountQuery.Type

export const TicketSearchQuery = Schema.Struct({
  q: Schema.optional(Schema.String),
  excludeGroupId: Schema.optional(GroupId),
  attachableTo: Schema.optional(TicketId),
  limit: Schema.optional(
    Schema.FiniteFromString.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 100 }))
    )
  )
})
export type TicketSearchQuery = typeof TicketSearchQuery.Type

export const TicketSections = Schema.Struct({
  counts: TicketCounts,
  sections: Schema.Record(TicketStatus, TicketListPage)
})
export type TicketSections = typeof TicketSections.Type

export const SprintSectionUnscheduled = Schema.Literal("unscheduled")
export type SprintSectionUnscheduled = typeof SprintSectionUnscheduled.Type

export const SPRINT_SECTION_UNSCHEDULED: SprintSectionUnscheduled =
  "unscheduled"

export const SprintSectionKey = Schema.Union([
  GroupId,
  SprintSectionUnscheduled
])
export type SprintSectionKey = typeof SprintSectionKey.Type

export const sprintSectionKey = (groupId: GroupId | null) =>
  groupId === null ? SPRINT_SECTION_UNSCHEDULED : groupId

export const TicketSprintSection = Schema.Struct({
  key: SprintSectionKey,
  count: Schema.Finite,
  page: TicketListPage,
  estimates: Schema.NullOr(EstimateSummary).pipe(
    Schema.withDecodingDefaultTypeKey(Effect.succeed(null))
  )
})
export type TicketSprintSection = typeof TicketSprintSection.Type

export const TicketSprintSections = Schema.Struct({
  total: Schema.Finite,
  counts: TicketCounts,
  sections: Schema.Array(TicketSprintSection)
})
export type TicketSprintSections = typeof TicketSprintSections.Type

export const EPIC_SECTION_NONE = "none" as const

export const EpicSectionKey = ParentFilter
export type EpicSectionKey = typeof EpicSectionKey.Type

export const TicketEpicSection = Schema.Struct({
  key: EpicSectionKey,
  parent: Schema.NullOr(TicketParent),
  count: Schema.Finite,
  page: TicketListPage
})
export type TicketEpicSection = typeof TicketEpicSection.Type

export const TicketEpicSections = Schema.Struct({
  total: Schema.Finite,
  counts: TicketCounts,
  sections: Schema.Array(TicketEpicSection)
})
export type TicketEpicSections = typeof TicketEpicSections.Type

export const BacklogGrouping = Schema.Literals([
  "status",
  "sprint",
  "epic",
  "parent"
])
export type BacklogGrouping = typeof BacklogGrouping.Type

export const TicketListSource = Schema.TaggedUnion({
  sections: { grouping: BacklogGrouping, query: TicketListQuery },
  sprintBoard: { groupId: GroupId, query: TicketListQuery }
})
export type TicketListSource = typeof TicketListSource.Type

export const TicketSequenceEntry = Schema.Struct({
  id: Ticket.fields.id,
  title: Ticket.fields.title
})
export type TicketSequenceEntry = typeof TicketSequenceEntry.Type

export const TicketSequence = Schema.Struct({
  within: Schema.Literals(["view", "epic", "parent"]),
  tickets: Schema.Array(TicketSequenceEntry)
})
export type TicketSequence = typeof TicketSequence.Type
