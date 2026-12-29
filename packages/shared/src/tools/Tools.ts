import { Tool, Toolkit } from "effect/ai"
import * as Context from "effect/Context"
import * as Schema from "effect/Schema"

import {
  ATTACHMENT_MAX_BYTES,
  OrgStorageStatus,
  PrepareAttachmentInput,
  PrepareAttachmentResult
} from "../attachments/Attachment"
import {
  Comment,
  CreateCommentInput,
  ResolveCommentInput
} from "../comments/Comment"
import { CommentId } from "../comments/CommentId"
import {
  Doc,
  DocContent,
  DocId,
  DocSpaceKind,
  DocSpaceSummary,
  DocTextHit,
  DocTitle,
  DocTree
} from "../docs/Doc"
import {
  AttachmentTooLarge,
  AttachmentTypeRejected,
  StorageConfigMissing,
  StorageError,
  StorageNotConnected,
  BranchNotFound,
  Forbidden,
  GitHubError,
  GitHubScopeInsufficient,
  GitHubTokenExpired,
  MentionInvalid,
  NotFound,
  RateLimited,
  RepoGone,
  SprintCompletedImmutable,
  Unauthorized,
  Validation,
  BodyEditFailed,
  BranchLinkConflict,
  CommentBodyInvalid,
  CommentThreadResolved,
  DocConflict,
  EstimateUnitMismatch,
  EstimationOff,
  GitHubConnectionConflict,
  HierarchyInvalid,
  InvalidBlocks,
  NonMemberAssignees,
  AgentAssigneeRefused,
  RelationInvalid,
  SprintInvalid,
  TicketArchiveConflict,
  TicketChanged,
  TicketMoveRejected,
  UnknownStatus,
  UnknownTags,
  UnknownType,
  UploadFailed
} from "../errors"
import { GroupFilter, TicketListQuery } from "../filters"
import { GitAutomationEvent } from "../github/GitAutomation"
import { AttachBranchInput, GitStatesResponse } from "../github/GitState"
import {
  CompleteSprintInput,
  CompleteSprintOutput,
  CreateGroupInput,
  Group,
  GroupDetail,
  GroupId,
  UpdateGroupInput,
  UpdateGroupTicketsOutput
} from "../groups/Group"
import { SprintState } from "../groups/sprints"
import {
  InboxEntry,
  InboxEntryId,
  InboxEntryStatus,
  InboxListScope,
  InboxRevision
} from "../inbox/InboxEntry"
import {
  BlockKey,
  LibraryContent,
  LibraryDescription,
  LibraryName,
  LibraryOrigin,
  TypeKey
} from "../library/Library"
import { TICKETS_APP_URI } from "../mcp/ticketsApp"
import { Org } from "../organizations/Org"
import { Page, Pagination } from "../pagination/Pagination"
import { Member, Project, ProjectDetail, Slug } from "../projects/Project"
import { ProjectStatus } from "../statuses/Status"
import { TicketSubscribers } from "../subscriptions/TicketSubscribers"
import { Tag, TagName } from "../tags/Tag"
import {
  AppendEdit,
  ReplaceTextEdit,
  TICKET_BODY_EDITS_MAX,
  TicketBodyEdits
} from "../tickets/bodyEdits"
import { MoveTicketInput, MoveTicketResult } from "../tickets/move"
import {
  ArchiveTicketInput,
  MarkTicketInput,
  CreateTicketInput,
  Ticket,
  TicketDetail,
  TicketId,
  TicketPriority,
  UpdateTicketInput
} from "../tickets/Ticket"
import { TicketActivityPage } from "../tickets/TicketActivity"
import {
  TicketDescriptionHistory,
  TicketDescriptionRevisionContent
} from "../tickets/TicketDescriptionHistory"
import {
  TicketTextHit,
  TicketTextSearchQuery
} from "../tickets/TicketTextSearch"
import { DocFile } from "./DocFile"
import { MeOutput } from "./MeOutput"
import { RebuildTicketIndexOutput } from "./RebuildTicketIndexOutput"

const TicketDetailWithBlocks = Schema.Struct({
  ...TicketDetail.fields,
  blocks: Schema.optional(
    Schema.Array(
      Schema.Struct({
        type: Schema.String,
        sync: Schema.Boolean,
        content: Schema.String
      })
    )
  )
})

const ESTIMATE_GUIDE =
  "An estimate in another unit than the project's fails with " +
  "`EstimateUnitMismatch`; any estimate while `estimation` is `off` fails " +
  "with `EstimationOff`."

const PARENT_GUIDE =
  "`parent` is the id of an epic, making the ticket one of its tickets, " +
  "or of another ticket, making it a sub-ticket. The hierarchy is at " +
  "most epic > ticket > sub-ticket: an epic can't have a parent, a " +
  "sub-ticket can't have sub-tickets, and a ticket with sub-tickets can " +
  "only go under an epic."

const BLOCK_FORMAT_POINTER =
  "The named-block format is described in the server instructions."

const MENTION_GUIDE =
  "Mentions are markdown links: `[Label](mention:user/<userId>)` for a " +
  "project member (ids from `list_members`) and " +
  "`[Label](mention:ticket/<T-N>)` for a ticket in the same project, or " +
  "`[Label](mention:ticket/<project-slug>/<T-N>)` for one in another " +
  "project of the organization, and " +
  "`[T-N](mention:comment/<T-N>/<commentId>)` for a comment on a ticket " +
  "(comment ids from `list_comments`); " +
  "unknown or malformed mentions fail with `MentionInvalid`."

const orgSlug = Slug.annotate({
  description: "The organization slug, from `list_orgs`."
})
const projectSlug = Slug.annotate({
  description: "The project slug, from `list_projects`."
})
const ticketId = TicketId.annotate({
  description: "A ticket id such as `T-12`."
})
const docId = DocId.annotate({
  description: "A doc id such as `k3v9x2ab`, from `list_docs`."
})
const docParentId = Schema.NullOr(DocId).annotate({
  description:
    "The doc to put this one under, from `list_docs`, or null for a " +
    "top-level doc. It has to be in the same space."
})
const docHome = Schema.optional(projectSlug).annotate({
  description:
    "The project the doc is in. A doc id is unique in the organization, so " +
    "leave this out; when passed, a doc that isn't in that project isn't " +
    "found."
})
const docsFilter = {
  space: Schema.optional(DocSpaceKind).annotate({
    description:
      "Only docs in your `personal` space, the organization's `general` " +
      "space, or any `project`."
  }),
  projectSlug: Schema.optional(projectSlug).annotate({
    description:
      "Only this project's docs. Can't be combined with the `personal` or " +
      "`general` space."
  })
}
const docContent = DocContent.annotate({
  description: "The doc's body as markdown, without frontmatter."
})
const DocBodyEdits = Schema.Array(
  Schema.Union([ReplaceTextEdit, AppendEdit])
).pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(TICKET_BODY_EDITS_MAX))
)
const groupId = GroupId.annotate({ description: "A group id such as `G-3`." })
const inboxEntryId = InboxEntryId.annotate({
  description: "An inbox entry id, from `list_inbox`."
})
const inboxRevision = InboxRevision.annotate({
  description:
    "The entry's `revision` from `list_inbox`. Only that revision is " +
    "changed: if newer activity arrived since, the entry stays as it is."
})
const inboxWrite: ToolHints = {
  readOnly: false,
  destructive: false,
  idempotent: true,
  openWorld: false
}

const removedTemplate = Schema.optionalKey(
  Schema.Never.annotate({
    message:
      "`template` was removed. Pass `type` with a key from `list_types` instead"
  })
)

const StatusWithAutomation = Schema.Struct({
  ...ProjectStatus.fields,
  setBy: Schema.optional(Schema.Array(GitAutomationEvent))
})

export class ToolCli extends Context.Service<
  ToolCli,
  Readonly<{
    command: readonly [string, ...ReadonlyArray<string>]
    summary: string
    args?: ReadonlyArray<string>
  }>
>()("@pp/shared/tools/Tools/ToolCli") {}

export class ToolFailure extends Schema.TaggedError<ToolFailure>()(
  "ToolFailure",
  { error: Schema.String, message: Schema.String }
) {}

export const ToolErrors = [
  Unauthorized,
  NotFound,
  Forbidden,
  Validation,
  BodyEditFailed,
  BranchLinkConflict,
  CommentBodyInvalid,
  CommentThreadResolved,
  DocConflict,
  EstimateUnitMismatch,
  EstimationOff,
  GitHubConnectionConflict,
  HierarchyInvalid,
  InvalidBlocks,
  NonMemberAssignees,
  AgentAssigneeRefused,
  RelationInvalid,
  SprintInvalid,
  TicketArchiveConflict,
  TicketChanged,
  TicketMoveRejected,
  UnknownStatus,
  UnknownTags,
  UnknownType,
  UploadFailed,
  MentionInvalid,
  AttachmentTooLarge,
  AttachmentTypeRejected,
  StorageNotConnected,
  StorageConfigMissing,
  StorageError,
  BranchNotFound,
  GitHubTokenExpired,
  GitHubScopeInsufficient,
  RepoGone,
  RateLimited,
  GitHubError,
  SprintCompletedImmutable
] as const

export type ToolError = Schema.Schema.Type<(typeof ToolErrors)[number]>

export type ToolHints =
  | Readonly<{ readOnly: true; openWorld: boolean }>
  | Readonly<{
      readOnly: false
      destructive: boolean
      idempotent: boolean
      openWorld: boolean
    }>

const ticketsApp = { ui: { resourceUri: TICKETS_APP_URI } }

const reads: ToolHints = { readOnly: true, openWorld: false }

const defineTool = <
  const Name extends string,
  Parameters extends Schema.Top,
  Success extends Schema.Top
>(
  name: Name,
  spec: Readonly<{
    title: string
    hints: ToolHints
    description: string
    cli: ToolCli["Service"]
    parameters: Parameters
    success: Success
  }>
) =>
  Tool.make(name, {
    description: spec.description,
    parameters: spec.parameters,
    success: spec.success,
    failure: ToolFailure,
    failureMode: "error"
  })
    .annotate(ToolCli, spec.cli)
    .annotate(Tool.Title, spec.title)
    .annotate(Tool.Readonly, spec.hints.readOnly)
    .annotate(
      Tool.Destructive,
      spec.hints.readOnly ? false : spec.hints.destructive
    )
    .annotate(
      Tool.Idempotent,
      spec.hints.readOnly ? true : spec.hints.idempotent
    )
    .annotate(Tool.OpenWorld, spec.hints.openWorld)

export const Tools = Toolkit.make(
  defineTool("me", {
    title: "Who am I",
    hints: reads,
    description:
      "Who you are: the authenticated user, including the `id` to use " +
      "when assigning yourself to a ticket, and each org you belong to " +
      "with your role there. Call this first when you don't know which " +
      "org to work in.",
    cli: {
      command: ["me"],
      summary: "Show who you are and the orgs you belong to."
    },
    parameters: Schema.Record(Schema.String, Schema.Never),
    success: MeOutput
  }),
  defineTool("list_orgs", {
    title: "List organizations",
    hints: reads,
    description:
      "List the organizations you belong to. Each `slug` is the `orgSlug` " +
      "other tools take. Paginated: pass `nextCursor` back as `cursor`.",
    cli: {
      command: ["orgs", "list"],
      summary: "List the organizations you belong to."
    },
    parameters: Pagination,
    success: Page(Org)
  }),
  defineTool("get_org", {
    title: "Get organization",
    hints: reads,
    description:
      "Fetch one organization by slug, including its attachment storage " +
      "status (`not_connected`, `active` or `broken`) and `lastCheckedAt` " +
      "(null when never checked). This is the stored result of the last " +
      "check, not a live test, and uploads still validate storage on " +
      "their own. If storage is not connected or broken, the user has to " +
      "fix it in organization settings before `prepare_ticket_attachment` " +
      "can work.",
    cli: {
      command: ["orgs", "get"],
      summary: "Show an organization and its storage status."
    },
    parameters: Schema.Struct({ orgSlug }),
    success: Schema.Struct({
      ...Org.fields,
      storage: Schema.Struct({
        status: OrgStorageStatus.fields.status,
        lastCheckedAt: OrgStorageStatus.fields.lastCheckedAt
      })
    })
  }),
  defineTool("list_projects", {
    title: "List projects",
    hints: reads,
    description:
      "List the projects in an org that you can see. Each `slug` is the " +
      "`projectSlug` other tools take, and `key` is the prefix of its " +
      "ticket ids (key `T` gives `T-12`). Paginated: pass `nextCursor` " +
      "back as `cursor`.",
    cli: {
      command: ["projects", "list"],
      summary: "List the projects in an organization."
    },
    parameters: Schema.Struct({ orgSlug, ...Pagination.fields }),
    success: Page(Project)
  }),
  defineTool("get_project", {
    title: "Get project",
    hints: reads,
    description:
      "Fetch one project: its name and ticket `key`, the GitHub " +
      "connections (`githubRepos`, every connected repository, and " +
      "`github`, the default one; null when no repository is connected, " +
      "in which case git automation never runs), the estimation unit " +
      "(`estimation`, see `create_ticket`), members, your `permissions`, " +
      "`links`, the team's labelled URLs such as dev servers, staging and " +
      "docs, and `body`, the project's own markdown description. Read " +
      "`body` for background before writing or refining tickets.",
    cli: {
      command: ["projects", "get"],
      summary: "Show a project, its members and settings."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug }),
    success: ProjectDetail
  }),
  defineTool("list_groups", {
    title: "List groups",
    hints: reads,
    description:
      "List a project's groups: sprints, epics, milestones and other sets " +
      "of tickets (ids like `G-3`). For sprints alone, `list_sprints` is " +
      "simpler. Paginated: pass `nextCursor` back as `cursor`.",
    cli: {
      command: ["groups", "list"],
      summary: "List sprints, epics, milestones and other groups."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      filter: Schema.optional(GroupFilter).annotate({
        description:
          "`{ kind?, active? }`; non-sprint groups are excluded when `active` is set."
      }),
      ...Pagination.fields
    }),
    success: Page(Group)
  }),
  defineTool("list_sprints", {
    title: "List sprints",
    hints: reads,
    description:
      "List a project's sprints, using the same rules as the app's sprint " +
      "page. Use this to find the current sprint, and `list_groups` for " +
      "epics and milestones. Paginated: pass `nextCursor` back as `cursor`.",
    cli: { command: ["sprints", "list"], summary: "List a project's sprints." },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      state: Schema.optional(SprintState).annotate({
        description:
          "`active` (running now), `planned` (future) or `completed` (past); omit for all."
      }),
      ...Pagination.fields
    }),
    success: Page(Group)
  }),
  defineTool("get_group", {
    title: "Get group",
    hints: reads,
    description:
      "Fetch one group (sprint, epic or milestone) by id (`G-N`): its " +
      "kind, dates, member ticket ids (`tickets`) and markdown `body`. A " +
      "completed sprint also has `snapshot`: every ticket it held when it " +
      "was completed, with the status and estimate each had then. To " +
      "read the tickets, call `list_tickets` with `groupId`.",
    cli: {
      command: ["groups", "get"],
      args: ["id"],
      summary: "Show a group and the tickets in it."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug, id: groupId }),
    success: GroupDetail
  }),
  defineTool("list_tickets", {
    title: "List tickets",
    hints: reads,
    description:
      "List a project's tickets in the project's manual order (the team's " +
      "ranking, top first) unless `sort` says otherwise. Items are summaries without the body; use `get_ticket` " +
      "for a ticket's description. Filters combine with AND, and a list " +
      "filter matches any of its values. `q` searches titles and ticket IDs only; use " +
      "`search_tickets` for descriptions and comments too. Items carry `parent` (the " +
      "epic or ticket above it as `{ id, title, type }`, or `null`), " +
      "`subTicketCount` and `subTicketDoneCount`. Ticket `status` values " +
      "are slugs; use the label from `list_statuses` in conversation. " +
      "Paginated: pass `nextCursor` back as `cursor`.",
    cli: {
      command: ["tickets", "list"],
      summary: "List and filter a project's tickets."
    },
    parameters: TicketListQuery.pipe(
      Schema.fieldsAssign({
        orgSlug,
        projectSlug,
        limit: Pagination.fields.limit
      })
    ),
    success: Page(Ticket)
  }).annotate(Tool.Meta, ticketsApp),
  defineTool("search_tickets", {
    title: "Search tickets",
    hints: reads,
    description:
      "Search unarchived tickets in one project across ids, titles, " +
      "descriptions and comments. Every word must match; put a phrase in " +
      "double quotes to keep its words together. " +
      "Returns ranked matches with the ticket id, title and " +
      "match location; description and comment matches include a snippet " +
      "with highlight ranges, and comment matches include the author. " +
      "Returns up to `limit` results (default 20, maximum 50), without " +
      "pagination. Use `get_ticket` for the full description and " +
      "`list_comments` for the discussion. For structured filters, use " +
      "`list_tickets`; its `q` only searches titles and ticket IDs.",
    cli: {
      command: ["tickets", "search"],
      args: ["q"],
      summary: "Search ticket titles, descriptions and comments."
    },
    parameters: TicketTextSearchQuery.pipe(
      Schema.fieldsAssign({ orgSlug, projectSlug }),
      Schema.toType
    ),
    success: Schema.Struct({ items: Schema.Array(TicketTextHit) })
  }).annotate(Tool.Meta, ticketsApp),
  defineTool("list_comments", {
    title: "List ticket comments",
    hints: reads,
    description:
      "Read a ticket's comments, including their markdown bodies, authors " +
      "and timestamps. Returns all comments, including imported Jira " +
      "comments. Use `list_ticket_activity` for changes to the ticket.",
    cli: {
      command: ["tickets", "comments"],
      args: ["id"],
      summary: "Read a ticket's discussion."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug, id: ticketId }),
    success: Schema.Array(Comment)
  }),
  defineTool("list_ticket_activity", {
    title: "List ticket activity",
    hints: reads,
    description:
      "Read a ticket's change history, newest first, including status, " +
      "property and relation changes. Git activity is included only when " +
      "you can read GitHub data, and clients don't get due date changes. Returns up to 50 stored events per page, " +
      "with consecutive changes coalesced, actors and referenced people. " +
      "Pass `nextCursor` back as `cursor` for older history. Comments are " +
      "separate: use `list_comments` to read the discussion.",
    cli: {
      command: ["tickets", "activity"],
      args: ["id"],
      summary: "Read a ticket's change history."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      id: ticketId,
      cursor: Pagination.fields.cursor
    }),
    success: TicketActivityPage
  }),
  defineTool("list_ticket_description_history", {
    title: "List ticket description history",
    hints: reads,
    description:
      "List the revisions of a ticket's description, newest first, with " +
      "who made each and when. Edits by the same person within 10 " +
      "minutes are coalesced into one revision. `available: false` marks " +
      "a revision whose before and after text is not stored, such as an " +
      "edit made before history was kept. Read one revision's text with " +
      "`get_ticket_description_revision`. Other changes to the ticket " +
      "are in `list_ticket_activity`.",
    cli: {
      command: ["tickets", "history"],
      args: ["id"],
      summary: "List the revisions of a ticket's description."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug, id: ticketId }),
    success: TicketDescriptionHistory
  }),
  defineTool("get_ticket_description_revision", {
    title: "Get ticket description revision",
    hints: reads,
    description:
      "Read the description markdown before and after one revision from " +
      "`list_ticket_description_history`: `fromBody` and `toBody` hold " +
      "the description only, never frontmatter or comments. A revision " +
      "marked `available: false` fails with `NotFound`. To restore an " +
      "earlier version, pass its text as `body` to `update_ticket`.",
    cli: {
      command: ["tickets", "revision"],
      args: ["id", "revisionId"],
      summary: "Show a ticket description before and after one revision."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      id: ticketId,
      revisionId: Schema.NonEmptyString.annotate({
        description: "A revision id, from `list_ticket_description_history`."
      })
    }),
    success: TicketDescriptionRevisionContent
  }),
  defineTool("get_ticket", {
    title: "Get ticket",
    hints: reads,
    description:
      "Fetch one ticket with what you need to work on it: its status " +
      "slug, assignees, branch, `stack`, pull request state (`gitState`) " +
      "and `body`, the markdown description. Synced blocks in `body` are " +
      "already resolved to their current definition text (ticks preserved " +
      "per ticket), and `blocks` splits `body` into its named blocks by " +
      "`type`, so you can read one section without parsing the markdown. " +
      "Read a ticket before updating it: `update_ticket` replaces the " +
      "whole body. `relations` lists the tickets it is blocked by, is " +
      "blocking, is related to, duplicates and is duplicated by, in both " +
      "directions. Use the label from `list_statuses` when naming its " +
      "status in conversation.",
    cli: {
      command: ["tickets", "get"],
      args: ["id"],
      summary: "Show a ticket with its description and git state."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug, id: ticketId }),
    success: TicketDetailWithBlocks
  }).annotate(Tool.Meta, ticketsApp),
  defineTool("list_statuses", {
    title: "List statuses",
    hints: reads,
    description:
      "List the project's statuses in workflow order. Each has a stable " +
      "`slug` (what ticket tools take), a `label` (what to say in " +
      "conversation) and an optional `description` of what the status " +
      "means for the team; follow it when deciding whether a ticket is " +
      "ready to start or finished. `setBy` lists the git events that move " +
      "a ticket into the status on their own: `branch_linked`, " +
      "`pr_draft_opened`, `pr_opened`, `pr_merged` (every pull request on " +
      "the ticket merged), `pr_closed` and `branch_deleted` (only before " +
      "the ticket's pull requests merge). Automation " +
      "runs only while the project has a GitHub repository connected " +
      "(`get_project`), and when `automationForwardOnly` is true it never " +
      "moves a ticket backwards. Don't set a status by hand that " +
      "automation will set for you. `setBy` and `automationForwardOnly` " +
      "are left out when you can't read the project's GitHub settings.",
    cli: {
      command: ["statuses", "list"],
      summary: "List a project's statuses in workflow order."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug }),
    success: Schema.Struct({
      statuses: Schema.Array(StatusWithAutomation),
      automationForwardOnly: Schema.optional(Schema.Boolean)
    })
  }),
  defineTool("list_tags", {
    title: "List tags",
    hints: reads,
    description:
      "List the tags defined in a project. Tickets can only use existing " +
      "tags: `create_ticket` and `update_ticket` fail on an unknown name. " +
      "Paginated: pass `nextCursor` back as `cursor`.",
    cli: { command: ["tags", "list"], summary: "List a project's tags." },
    parameters: Schema.Struct({ orgSlug, projectSlug, ...Pagination.fields }),
    success: Page(Tag)
  }),
  defineTool("list_members", {
    title: "List members",
    hints: reads,
    description:
      "List the project's members with their role. Use a member's `id` in " +
      "ticket `assignees` and in `[Label](mention:user/<id>)` mentions. " +
      "Paginated: pass `nextCursor` back as `cursor`.",
    cli: {
      command: ["members", "list"],
      summary: "List a project's members and their roles."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug, ...Pagination.fields }),
    success: Page(Member)
  }),
  defineTool("get_git_state", {
    title: "Check Git state",
    hints: { readOnly: true, openWorld: true },
    description:
      "Read the stored GitHub state of a project's tickets, as webhooks and " +
      "the last sync left it, keyed by ticket id in " +
      "`states`, or for one ticket with `ticketId`. Each state's `tag` " +
      "says where the ticket stands: `no_branch`, `branch_pending` or " +
      "`pr_pending` (still being set up), `branch_no_pr`, `pr_open` (with " +
      "`draft` and `checks`: `passing`, `failing`, `pending`, `neutral` " +
      "or `none`), `pr_merged`, `pr_closed`, or `stale_branch` (the " +
      "linked branch no longer exists on GitHub). `stacks` holds the pull " +
      "request of each stacked layer, and `repoStatus` and `tokenStatus` " +
      "report problems with the repository connection. Use this to check " +
      "pull requests and CI across a project; `get_ticket` carries the " +
      "same `gitState` for a single ticket. This only reads: it never " +
      "links branches or moves statuses. `sync_git_state` does.",
    cli: {
      command: ["git", "state"],
      args: ["ticketId"],
      summary: "Show tickets' branch and pull request state."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      ticketId: Schema.optional(TicketId).annotate({
        description: "Limit the result to one ticket."
      })
    }),
    success: GitStatesResponse
  }),
  defineTool("sync_git_state", {
    title: "Sync Git state",
    hints: {
      readOnly: false,
      destructive: true,
      idempotent: true,
      openWorld: true
    },
    description:
      "Fetch GitHub state and run git automation on it: update pull " +
      "requests and stack layers, mark deleted branches stale and move " +
      "statuses per `setBy` in `list_statuses`. With `ticketId` it fetches " +
      "only that ticket's branches; without it, it also links branches and " +
      "pull requests that name a ticket, then refreshes every ticket still " +
      "in progress. A background sweep refreshes each ticket on its own " +
      "schedule, usually within a minute of GitHub activity but later " +
      "while GitHub's rate limit is low, so call this when you need the " +
      "result now. Returns the same " +
      "shape as `get_git_state`; `transitioned` lists the status moves " +
      "and `changedTicketIds` the tickets written.",
    cli: {
      command: ["git", "sync"],
      args: ["ticketId"],
      summary: "Refresh git state and run git automation."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      ticketId: Schema.optional(TicketId).annotate({
        description: "Limit the result to one ticket."
      })
    }),
    success: GitStatesResponse
  }),
  defineTool("get_project_doc", {
    title: "Get project document",
    hints: reads,
    description:
      "Raw source of the project's `project.md`: YAML frontmatter and " +
      "markdown body, exactly as stored. `get_project` returns the same " +
      "data parsed, plus members and permissions; use this when you need " +
      "the file verbatim.",
    cli: {
      command: ["projects", "doc"],
      summary: "Print a project's markdown file as stored."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug }),
    success: DocFile
  }),
  defineTool("get_group_doc", {
    title: "Get group document",
    hints: reads,
    description:
      "Raw source of a group's markdown file: YAML frontmatter and body, " +
      "exactly as stored. A sprint's file has no ticket list: each ticket " +
      "names its sprint in its own frontmatter (`sprint`). `get_group` " +
      "returns the parsed data with the sprint's tickets; use this when " +
      "you need the file verbatim.",
    cli: {
      command: ["groups", "doc"],
      args: ["id"],
      summary: "Print a group's markdown file as stored."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug, id: groupId }),
    success: DocFile
  }),
  defineTool("get_ticket_doc", {
    title: "Get ticket document",
    hints: reads,
    description:
      "Raw source of a ticket's markdown file: YAML frontmatter and body, " +
      "exactly as stored. Prefer `get_ticket`, which returns the parsed " +
      "ticket with resolved blocks and git state; use this when you need " +
      "the file verbatim.",
    cli: {
      command: ["tickets", "doc"],
      args: ["id"],
      summary: "Print a ticket's markdown file as stored."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug, id: ticketId }),
    success: DocFile
  }),
  defineTool("list_doc_spaces", {
    title: "List doc spaces",
    hints: reads,
    description:
      "List the doc spaces you can read: your own `personal` one, the " +
      "organization's `general` one, and one per `project` with its " +
      "`projectSlug`. Each has its number of docs (`docCount`) and whether " +
      "you may change them (`canWrite`).",
    cli: {
      command: ["docs", "spaces"],
      summary: "List the doc spaces you can read."
    },
    parameters: Schema.Struct({ orgSlug }),
    success: Schema.Array(DocSpaceSummary)
  }),
  defineTool("list_docs", {
    title: "List docs",
    hints: reads,
    description:
      "List docs: written pages, separate from tickets. Pass `projectSlug` " +
      "for one project's docs, `space` for one kind of space, or neither for " +
      "every doc you can read. Returns every doc's `id`, `title`, `space` " +
      "and `parentId` (null at the top level of its space), so the trees can " +
      "be rebuilt from it. Read one with `get_doc`.",
    cli: {
      command: ["docs", "list"],
      summary: "List docs."
    },
    parameters: Schema.Struct({ orgSlug, ...docsFilter }),
    success: DocTree
  }),
  defineTool("search_docs", {
    title: "Search docs",
    hints: reads,
    description:
      "Search docs by title and content: one project's with `projectSlug`, " +
      "one kind of space's with `space`, or every doc you can read with " +
      "neither. Every word must match; put a phrase in double quotes to " +
      "keep its words together. " +
      "Returns ranked matches with the doc's id, title and space; " +
      "content matches include a snippet with highlight ranges. Returns up " +
      "to `limit` results (default 20, maximum 50). Read a doc with " +
      "`get_doc`.",
    cli: {
      command: ["docs", "search"],
      args: ["q"],
      summary: "Search doc titles and content."
    },
    parameters: TicketTextSearchQuery.pipe(
      Schema.fieldsAssign({ orgSlug, ...docsFilter }),
      Schema.toType
    ),
    success: Schema.Array(DocTextHit)
  }),
  defineTool("get_doc", {
    title: "Get doc",
    hints: reads,
    description:
      "Read a doc: its title, its `space`, its `parentId`, whether you may " +
      "change it (`canWrite`) and its markdown `content`. " +
      "Find doc ids with `list_docs` or `search_docs`.",
    cli: {
      command: ["docs", "get"],
      args: ["id"],
      summary: "Read a doc."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug: docHome, id: docId }),
    success: Doc
  }),
  defineTool("create_doc", {
    title: "Create doc",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: false,
      openWorld: false
    },
    description:
      "Create a doc with a title and markdown content, at the top level or " +
      "under another doc (`parentId`). Say where it goes: `projectSlug` for " +
      "a project's docs, or `space` for your `personal` docs, which only you " +
      "can read, or the organization's `general` docs, which every member " +
      "can. Returns the new doc with its `id`. " +
      "A parent too many levels deep fails with `DocConflict`.",
    cli: {
      command: ["docs", "create"],
      summary: "Create a doc."
    },
    parameters: Schema.Struct({
      orgSlug,
      space: Schema.optional(DocSpaceKind).annotate({
        description:
          "The space to create the doc in: `personal`, `general` or " +
          "`project`. Leave it out when you pass `projectSlug`."
      }),
      projectSlug: Schema.optional(projectSlug).annotate({
        description: "The project to create the doc in."
      }),
      title: DocTitle,
      content: Schema.optional(docContent),
      parentId: Schema.optional(docParentId)
    }),
    success: Doc
  }),
  defineTool("update_doc", {
    title: "Update doc",
    hints: {
      readOnly: false,
      destructive: true,
      idempotent: false,
      openWorld: false
    },
    description:
      "Rename a doc, change its content, or both. Read it with `get_doc` " +
      "first.\n\n" +
      "`edits` changes part of the content and is the safe way to edit a " +
      "doc people may be writing in. Each entry runs in order against the " +
      "doc's latest text, including what others wrote after you read it: " +
      '`{ kind: "replace", oldText, newText, replaceAll? }` replaces exact ' +
      "text (it must match once, or set `replaceAll`); " +
      '`{ kind: "append", text }` adds markdown at the end. If any edit ' +
      "fails, nothing is saved and `BodyEditFailed` names the edit's " +
      "index.\n\n" +
      "`content` replaces the whole doc, for a rewrite. Anything others " +
      "changed since you read the doc is replaced too, so read it right " +
      "before. Typing that arrives while your write lands is kept. " +
      "`edits` can't be combined with `content`. Returns the updated doc.",
    cli: {
      command: ["docs", "update"],
      args: ["id"],
      summary: "Rename a doc or replace its content."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug: docHome,
      id: docId,
      title: Schema.optional(DocTitle),
      content: Schema.optional(docContent),
      edits: Schema.optional(DocBodyEdits).annotate({
        description:
          'Edits to the content, run in order: `{ kind: "replace", ' +
          'oldText, newText, replaceAll? }` or `{ kind: "append", text }`. ' +
          "Can't be combined with `content`."
      })
    }),
    success: Doc
  }),
  defineTool("move_doc", {
    title: "Move doc",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: true,
      openWorld: false
    },
    description:
      "Move a doc, with the docs under it, under another doc or to the top " +
      "level (`parentId` null). To move it to another space, pass " +
      "`targetProjectSlug` for a project, or `targetSpace` for your " +
      "`personal` or the organization's `general` docs; then `parentId` is a " +
      "doc in that space, and without one it goes to the top level. A move " +
      "to another space changes who can read the docs, and keeps their ids. " +
      "Moving a doc under itself or one of its own " +
      "docs fails with `DocConflict`. Returns the moved doc.",
    cli: {
      command: ["docs", "move"],
      args: ["id"],
      summary: "Move a doc under another doc, or to another space."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug: docHome,
      id: docId,
      parentId: Schema.optional(docParentId).annotate({
        description:
          "The doc to put this one under, or null for the top level. " +
          "Required unless you move the doc to another space."
      }),
      targetSpace: Schema.optional(DocSpaceKind).annotate({
        description:
          "The space to move the doc to: `personal`, `general` or " +
          "`project`. Leave it out when you pass `targetProjectSlug`, or to " +
          "stay in the same space."
      }),
      targetProjectSlug: Schema.optional(projectSlug).annotate({
        description: "The project to move the doc to."
      })
    }),
    success: Doc
  }),
  defineTool("list_blocks", {
    title: "List blocks",
    hints: reads,
    description:
      "List the blocks available to a project: the org's and the " +
      "project's own, with project overriding org. Built-in starting " +
      "points only count once the org or project has adopted them. Each " +
      "entry's `content` is the block's canonical markdown, exactly as it " +
      'should appear inside `<block type="key">…</block>` in a ticket ' +
      "body, including any trailing `{{hint}}` placeholder text (e.g. " +
      "`**Expected:**{{what should have happened}}`) showing what to fill " +
      "in. Hints are never written into a ticket: replace each one with " +
      "real content, or delete the hint text and leave the rest of the " +
      "line as-is. Hidden blocks are omitted. `sync` true means the block " +
      "is a shared, managed definition. " +
      BLOCK_FORMAT_POINTER,
    cli: {
      command: ["blocks", "list"],
      summary: "List the blocks a project can use."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug }),
    success: Schema.Array(
      Schema.Struct({
        key: BlockKey,
        name: LibraryName,
        description: LibraryDescription,
        sync: Schema.Boolean,
        origin: LibraryOrigin,
        content: LibraryContent
      })
    )
  }),
  defineTool("list_types", {
    title: "List types",
    hints: reads,
    description:
      "List the ticket types a project has: the built-in ones, the org's " +
      "and the project's own, with project overriding org. An entry's " +
      "`key` is the value a ticket's `type` takes, and `priority` and " +
      "`tags` are the defaults a new ticket of that type gets. Each " +
      "entry's `body` is the type's starting description fully expanded, " +
      "its block references resolved to their current definitions, with " +
      "`{{hint}}` placeholders kept so you can see what to fill in. Pass " +
      "the `key` as `type` to `create_ticket` without a `body` to have " +
      "the server write that starting description (with hints stripped) " +
      "into the new ticket. Hidden types are omitted. " +
      BLOCK_FORMAT_POINTER,
    cli: {
      command: ["types", "list"],
      summary: "List the ticket types a project has."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug }),
    success: Schema.Array(
      Schema.Struct({
        key: TypeKey,
        name: LibraryName,
        description: LibraryDescription,
        priority: Schema.NullOr(TicketPriority),
        tags: Schema.Array(TagName),
        body: Schema.String
      })
    )
  }),
  defineTool("create_ticket", {
    title: "Create ticket",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: false,
      openWorld: false
    },
    description:
      "Create a ticket in a project. Follow the ticket-writing guidance " +
      "in the server instructions: check for an existing ticket first, " +
      "pick a type from `list_types`, and write a title and summary that " +
      "someone without your context can follow.\n\n" +
      "`title` is required; every other field has a default. " +
      PARENT_GUIDE +
      " An unknown tag name fails. " +
      ESTIMATE_GUIDE +
      "\n\n" +
      "With a `type` and no `body`, the server starts the ticket from " +
      "that type's starting description with hints stripped, and gives " +
      "it the type's default priority and tags unless you pass them. " +
      "With both, `body` wins and the type still supplies those " +
      "defaults. Pass `null` as `type` for a ticket without a type; an " +
      "unknown key fails with `UnknownType`.\n\n" +
      "A malformed block in `body` fails with `InvalidBlocks` naming the " +
      "line. " +
      BLOCK_FORMAT_POINTER +
      " " +
      MENTION_GUIDE +
      " Returns the full ticket, with the same `blocks` breakdown as " +
      "`get_ticket`.",
    cli: {
      command: ["tickets", "create"],
      args: ["title"],
      summary: "Create a ticket."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      ...CreateTicketInput.fields,
      template: removedTemplate
    }),
    success: TicketDetailWithBlocks
  }).annotate(Tool.Meta, ticketsApp),
  defineTool("update_ticket", {
    title: "Update ticket",
    hints: {
      readOnly: false,
      destructive: true,
      idempotent: false,
      openWorld: false
    },
    description:
      "Update a ticket. Every field is optional and omitted fields are " +
      "left unchanged. " +
      PARENT_GUIDE +
      " A ticket with children can't switch between epic and another " +
      "type. `type` takes a key from `list_types`, or `null` for no " +
      "type. Changing it replaces the description with the new type's " +
      "starting description (hints stripped) only while the description " +
      "is empty or still an untouched starting description; priority " +
      "and tags change only when passed. " +
      ESTIMATE_GUIDE +
      "\n\n" +
      "`edits` changes part of the description without resending it, and " +
      "is the way to make small changes such as ticking an acceptance " +
      "criterion or adding an attachment. Each entry runs in order " +
      "against the current stored description: " +
      '`{ kind: "replace", oldText, newText, replaceAll? }` replaces ' +
      "exact text (it must match once, or set `replaceAll`); " +
      '`{ kind: "append", text }` adds markdown at the end; ' +
      '`{ kind: "replace_block", type, content }` replaces the content ' +
      "of the one named block of that type, heading included, keeping its " +
      "tags (synced blocks can't be replaced). If any edit fails, nothing " +
      "is saved and `BodyEditFailed` names the edit's index. `edits` can't be " +
      "combined with `body`.\n\n" +
      "For a rewrite, read the current body with `get_ticket`, edit it, " +
      "and send it back in full as `body` so nothing is lost. Fill named " +
      "blocks in rather than replacing them; a malformed block fails " +
      "with `InvalidBlocks` naming the line. " +
      BLOCK_FORMAT_POINTER +
      " " +
      MENTION_GUIDE +
      "\n\n" +
      "The branch can't be changed here; use `attach_branch`. Returns the " +
      "full ticket after the update, with the same `blocks` breakdown as " +
      "`get_ticket`.",
    cli: {
      command: ["tickets", "update"],
      args: ["id"],
      summary: "Change a ticket's fields or description."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      id: ticketId,
      ...UpdateTicketInput.fields,
      template: removedTemplate,
      edits: Schema.optional(TicketBodyEdits).annotate({
        description:
          'Edits to the description, run in order: `{ kind: "replace", oldText, newText, replaceAll? }`, ' +
          '`{ kind: "append", text }` or `{ kind: "replace_block", type, content }`. ' +
          "Can't be combined with `body`."
      }),
      expectedUpdatedAt: Schema.optional(Schema.DateFromString).annotate({
        description:
          "The `updatedAt` you read; the update fails with `TicketChanged` if the ticket changed since."
      })
    }),
    success: TicketDetailWithBlocks
  }).annotate(Tool.Meta, ticketsApp),
  defineTool("archive_ticket", {
    title: "Archive ticket",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: true,
      openWorld: false
    },
    description:
      "Archive a ticket once it is no longer needed, for example after " +
      "folding it into another ticket or superseding it. Archiving is not " +
      "deletion: the ticket keeps its id, description, comments and " +
      "history, drops out of `list_tickets` and boards, and " +
      "`restore_ticket` brings it back unchanged. Permanent deletion is " +
      "left to people in the app. Sub-tickets are not archived with their " +
      "parent.\n\n" +
      "`reason` is recorded on the ticket's activity, attributed to you; " +
      "name the ticket that replaces it, e.g. " +
      "`Folded into [T-238](mention:ticket/T-238)`. Pass `duplicateOf` " +
      "when the ticket repeats another one: it links the two and archives " +
      "this one in one step, and restoring it later drops the link. " +
      MENTION_GUIDE +
      " Archiving an archived ticket fails with `TicketArchiveConflict`. Returns the " +
      "ticket with `archivedAt` set.",
    cli: {
      command: ["tickets", "archive"],
      args: ["id"],
      summary: "Archive a ticket you no longer need."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      id: ticketId,
      reason: ArchiveTicketInput.fields.reason.annotate({
        description:
          "Why the ticket is archived, as markdown up to 20,000 characters."
      }),
      duplicateOf: ArchiveTicketInput.fields.duplicateOf
    }),
    success: TicketDetail
  }),
  defineTool("mark_ticket", {
    title: "Mark ticket",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: true,
      openWorld: false
    },
    description:
      "Link a ticket to another ticket in the same project: `blockedBy` " +
      "(this ticket can't start until `target` is done), `blocking` (the " +
      "reverse) or `related`. The link is stored on the ticket that waits, " +
      "so `blocking` writes `target`. A blocker that would make a loop " +
      "fails with `RelationInvalid` naming the chain in `ids`; remove one " +
      "of those links first. To " +
      "mark a duplicate, use `archive_ticket` with `duplicateOf`. Returns " +
      "the ticket with its `relations`.",
    cli: {
      command: ["tickets", "mark"],
      args: ["id", "kind", "target"],
      summary: "Mark a ticket as blocked by, blocking or related to another."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      id: ticketId,
      ...MarkTicketInput.fields
    }),
    success: TicketDetail
  }),
  defineTool("unmark_ticket", {
    title: "Unmark ticket",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: true,
      openWorld: false
    },
    description:
      "Remove a `blockedBy`, `blocking` or `related` link between two " +
      "tickets, whichever ticket stores it. Removing a link that doesn't " +
      "exist does nothing. Returns the ticket with its `relations`.",
    cli: {
      command: ["tickets", "unmark"],
      args: ["id", "kind", "target"],
      summary: "Remove a blocked by, blocking or related link."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      id: ticketId,
      ...MarkTicketInput.fields
    }),
    success: TicketDetail
  }),
  defineTool("restore_ticket", {
    title: "Restore ticket",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: true,
      openWorld: false
    },
    description:
      "Restore an archived ticket so it shows in `list_tickets` and " +
      "boards again, with its status, description and history as they " +
      "were. Find archived tickets with `list_tickets` and `archived` set " +
      "to true, and read one with `get_ticket`. Restoring a " +
      "ticket that isn't archived fails with `TicketArchiveConflict`. Returns the ticket " +
      "with `archivedAt` null.",
    cli: {
      command: ["tickets", "restore"],
      args: ["id"],
      summary: "Bring back an archived ticket."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug, id: ticketId }),
    success: TicketDetail
  }),
  defineTool("subscribe_ticket", {
    title: "Subscribe to ticket",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: true,
      openWorld: false
    },
    description:
      "Subscribe to a ticket so its comments, status changes and other " +
      "updates reach you. You are already subscribed to tickets you create, " +
      "are assigned to, comment on or are mentioned in. Subscribing again " +
      "does nothing. Returns whether you are subscribed and who is.",
    cli: {
      command: ["tickets", "subscribe"],
      args: ["id"],
      summary: "Subscribe to a ticket."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug, id: ticketId }),
    success: TicketSubscribers
  }),
  defineTool("unsubscribe_ticket", {
    title: "Unsubscribe from ticket",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: true,
      openWorld: false
    },
    description:
      "Unsubscribe from a ticket. The unsubscribe sticks when you comment on " +
      "the ticket later, but being assigned to it or mentioned in it again " +
      "subscribes you again. Returns whether you are subscribed and who is.",
    cli: {
      command: ["tickets", "unsubscribe"],
      args: ["id"],
      summary: "Unsubscribe from a ticket."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug, id: ticketId }),
    success: TicketSubscribers
  }),
  defineTool("move_ticket", {
    title: "Move ticket to another project",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: false,
      openWorld: false
    },
    description:
      "Move a ticket to another project in the same organization, for " +
      "example out of an inbox project into the project that will do the " +
      "work. The ticket gets a new id in the destination and keeps its " +
      "description, comments, attachments and history; its old id and URL " +
      "keep resolving to it. Sub-tickets move with it. An epic that still " +
      "has tickets can't be moved and fails with `TicketMoveRejected`.\n\n" +
      "What the destination doesn't have is dropped: a type it doesn't " +
      "have (an epic stays an epic), tags it doesn't " +
      "define, assignees who aren't members there, an estimate in another " +
      "unit, sprint and epic membership, relations to tickets that stay " +
      "behind, and the branch link unless both " +
      "projects use the same repository. `status` picks the destination " +
      "status; without it the ticket keeps its status when the destination " +
      "has it and takes the destination's first status otherwise.\n\n" +
      "Mentions are kept: those in the ticket that point at the old " +
      "project become cross-project mentions, and mentions of the ticket " +
      "in its old project are repointed. Only a PM of the ticket's project " +
      "can move it, and you need to be able to create tickets in the " +
      "destination. Returns the destination project and " +
      "the new id, with `moved` listing every old and new id and what was " +
      "dropped from each ticket.",
    cli: {
      command: ["tickets", "move"],
      args: ["id"],
      summary: "Move a ticket to another project."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      id: ticketId,
      ...MoveTicketInput.fields
    }),
    success: MoveTicketResult
  }),
  defineTool("prepare_ticket_attachment", {
    title: "Prepare attachment upload",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: false,
      openWorld: true
    },
    description:
      "Prepare an attachment upload for an existing ticket. Requires organization storage " +
      `and project membership. Accepts non-empty files up to ${ATTACHMENT_MAX_BYTES / (1024 * 1024)} MiB; ` +
      "the server measures the file size. " +
      "Returns ready-to-paste markdown using the filename as its label and the permanent URL with display parameters. " +
      "POST the local file to the returned uploadUrl: curl --fail-with-body --request POST " +
      "--data-binary '@/path/to/file' --header 'Content-Type: <contentType>' '<uploadUrl>'. " +
      "The HTTP response returns the committed id, permanent url, filename, and contentType; " +
      "no separate commit call is needed. The uploadUrl is a temporary credential: " +
      "use it only for the upload, and prepare again if it expires. Retrying a completed " +
      "upload returns its metadata without replacing its bytes. After a successful upload, " +
      "add the returned markdown with an update_ticket append edit. " +
      "Only insert markdown after the upload succeeds. Never save uploadUrl in markdown. " +
      "Does not modify the description automatically. Do not send file paths or base64 as " +
      "file content. If storage is not connected, connect it in organization settings and retry.",
    cli: {
      command: ["attachments", "prepare"],
      args: ["ticketId", "filename"],
      summary: "Prepare a file upload for a ticket."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      ticketId,
      filename: PrepareAttachmentInput.fields.filename,
      contentType: PrepareAttachmentInput.fields.contentType,
      density: Schema.optional(Schema.Literals(["rich", "compact"])).annotate({
        description: "`rich` (default, expanded) or `compact` (inline chip)."
      }),
      width: Schema.optional(
        Schema.Finite.pipe(
          Schema.check(Schema.isInt()),
          Schema.check(Schema.isGreaterThan(0))
        )
      ).annotate({
        description:
          "Display width in pixels for expanded images; compact images keep it for later expansion. No effect on files."
      })
    }),
    success: Schema.Struct({
      ...PrepareAttachmentResult.fields,
      markdown: Schema.String
    })
  }),
  defineTool("create_comment", {
    title: "Comment on ticket",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: false,
      openWorld: false
    },
    description:
      "Add a comment to a ticket, attributed to you. `body` is CommonMark " +
      "markdown, 1–20,000 characters. Use it to record what you did, for " +
      "example after opening a pull request: what changed, the PR link, " +
      "and anything a reviewer should know. Pass `replyTo` with a comment " +
      "id from `list_comments` to answer in that comment's thread. " +
      MENTION_GUIDE +
      " Returns the created comment.",
    cli: {
      command: ["tickets", "comment"],
      args: ["ticketId"],
      summary: "Comment on a ticket."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      ticketId,
      ...CreateCommentInput.fields
    }),
    success: Comment
  }),
  defineTool("resolve_comment", {
    title: "Resolve comment thread",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: true,
      openWorld: false
    },
    description:
      "Resolve or reopen the thread a comment belongs to. `commentId` can be " +
      "any comment in the thread from `list_comments`; the thread's first " +
      "comment records who resolved it and when. A resolved thread takes no " +
      "replies until it is reopened. Resolve a thread once what it asked " +
      "for is done. Returns the thread's first comment.",
    cli: {
      command: ["tickets", "resolve-comment"],
      args: ["ticketId", "commentId"],
      summary: "Resolve or reopen a comment thread."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      ticketId,
      commentId: CommentId,
      ...ResolveCommentInput.fields
    }),
    success: Comment
  }),
  defineTool("attach_branch", {
    title: "Attach branch",
    hints: {
      readOnly: false,
      destructive: true,
      idempotent: true,
      openWorld: true
    },
    description:
      "Link a GitHub branch to a ticket as the ticket's own branch. " +
      "Create and push the branch with your own git tooling first: the " +
      "name is checked against a connected repository (`repoId`, default: " +
      "the ticket's repository, then the project's default one), and a " +
      "branch that doesn't exist fails with `BranchNotFound`. A ticket " +
      "lives in one repository. Put the " +
      "ticket id in the branch name (e.g. `feat/T-12-short-description`).\n\n" +
      "Opening a pull request also links its branch automatically when " +
      "the PR mentions exactly one ticket, through the branch name, the " +
      "PR title or a closing keyword such as `Closes T-12` in its body. " +
      "Call this tool to link the branch before a pull request exists, or " +
      "when the PR doesn't mention the ticket.\n\n" +
      "This replaces any branch the ticket already has (`branch` in " +
      "`get_ticket`); to add branches on top of it for stacked pull " +
      "requests, use `stack_branch`. Linking can move the ticket's status " +
      "when a status is set by `branch_linked` (see `list_statuses`). " +
      "Returns the updated ticket.",
    cli: {
      command: ["branches", "attach"],
      args: ["id", "name"],
      summary: "Link a GitHub branch to a ticket."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      id: ticketId,
      ...AttachBranchInput.fields
    }),
    success: TicketDetail
  }),
  defineTool("stack_branch", {
    title: "Stack branch",
    hints: {
      readOnly: false,
      destructive: true,
      idempotent: true,
      openWorld: true
    },
    description:
      "Add a GitHub branch to the stack on top of a ticket's own branch, " +
      "for work split into stacked pull requests (e.g. with `gh stack`). " +
      "Call it once per layer above the ticket's branch, bottom to top. " +
      "The ticket needs a branch first (`attach_branch`), the branch must " +
      "exist on the connected repository (`BranchNotFound` otherwise) and " +
      "it can't belong to another ticket (`BranchLinkConflict`). A pull request " +
      "that mentions the ticket is also stacked automatically when it " +
      "opens on a ticket that already has a branch. Pull request state " +
      "for each layer comes from GitHub. Returns the updated ticket.",
    cli: {
      command: ["branches", "stack"],
      args: ["id", "name"],
      summary: "Stack a branch on top of a ticket's branch."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      id: ticketId,
      ...AttachBranchInput.fields
    }),
    success: TicketDetail
  }),
  defineTool("unstack_branch", {
    title: "Unstack branch",
    hints: {
      readOnly: false,
      destructive: true,
      idempotent: true,
      openWorld: false
    },
    description:
      "Remove a branch from a ticket's stack. The branch is remembered as " +
      "ignored so it is not stacked on the ticket again automatically; " +
      "`stack_branch` adds it back. Fails with `BranchLinkConflict` when the branch " +
      "is not stacked on the ticket. Returns the updated ticket.",
    cli: {
      command: ["branches", "unstack"],
      args: ["id", "name"],
      summary: "Take a branch off a ticket's stack."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      id: ticketId,
      ...AttachBranchInput.fields
    }),
    success: TicketDetail
  }),
  defineTool("create_sprint", {
    title: "Create sprint",
    hints: {
      readOnly: false,
      destructive: true,
      idempotent: false,
      openWorld: false
    },
    description:
      "Create a sprint in a project. This tool only creates sprints, not " +
      "epics or milestones. Set the sprint's markdown `body` afterwards " +
      "with `update_sprint`. Returns the created sprint.",
    cli: {
      command: ["sprints", "create"],
      args: ["name"],
      summary: "Create a sprint."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      name: CreateGroupInput.fields.name,
      body: CreateGroupInput.fields.body,
      color: CreateGroupInput.fields.color,
      startsAt: CreateGroupInput.fields.startsAt,
      endsAt: CreateGroupInput.fields.endsAt,
      tickets: CreateGroupInput.fields.tickets
    }),
    success: Group
  }),
  defineTool("update_sprint", {
    title: "Update sprint",
    hints: {
      readOnly: false,
      destructive: true,
      idempotent: true,
      openWorld: false
    },
    description:
      "Update a sprint's metadata. Targets `kind: 'sprint'` groups only — " +
      "passing the id of an epic or milestone fails with `SprintInvalid` " +
      "(`kind: not_a_sprint`). Every field is optional; omitted " +
      "fields are left unchanged. To complete a sprint, use " +
      "`complete_sprint` (it carries destination semantics for " +
      "carryover); this tool deliberately excludes `completedAt`. Returns " +
      "the updated sprint.",
    cli: {
      command: ["sprints", "update"],
      args: ["id"],
      summary: "Change a sprint's name, dates or description."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      id: groupId,
      name: UpdateGroupInput.fields.name,
      body: UpdateGroupInput.fields.body,
      color: UpdateGroupInput.fields.color,
      startsAt: UpdateGroupInput.fields.startsAt,
      endsAt: UpdateGroupInput.fields.endsAt
    }),
    success: GroupDetail
  }),
  defineTool("complete_sprint", {
    title: "Complete sprint",
    hints: {
      readOnly: false,
      destructive: true,
      idempotent: false,
      openWorld: false
    },
    description:
      "Complete a sprint, sending any carryover (non-`done`) tickets to " +
      "the chosen destination. Targets `kind: 'sprint'` groups only — " +
      "passing the id of an epic or milestone fails with `SprintInvalid` " +
      "(`kind: not_a_sprint`). " +
      "Already-completed sprints fail with `SprintCompletedImmutable`. " +
      "Returns the now-completed sprint plus the `carried` ticket ids the " +
      "server moved to the destination.",
    cli: {
      command: ["sprints", "complete"],
      args: ["id"],
      summary: "Complete a sprint and move its unfinished tickets."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      id: groupId,
      ...CompleteSprintInput.fields
    }),
    success: CompleteSprintOutput
  }),
  defineTool("rebuild_ticket_index", {
    title: "Rebuild ticket index",
    hints: {
      readOnly: false,
      destructive: false,
      idempotent: true,
      openWorld: false
    },
    description:
      "Rebuild the operational ticket index for a project from its markdown " +
      "ticket documents (the source of truth). The index powers ticket " +
      "lists, counts, search, tag usage, and branch/PR routing; it is kept " +
      "in sync on every write and reconciled on backend boot, so this repair " +
      "action is only needed when drift is suspected. The rebuild is " +
      "transactional (the project's rows are replaced atomically) and " +
      "idempotent. Requires the PM role on the project. Returns " +
      "the drift that was detected (ticket ids `missing` from the index, " +
      "`orphaned` rows with no backing document, and `stale` rows whose " +
      "content was out of date), the number of documents `indexed`, the " +
      "number `skipped` because they were unreadable, and whether the index " +
      "was actually `rebuilt`.",
    cli: {
      command: ["tickets", "rebuild-index"],
      summary: "Rebuild a project's ticket index from its files."
    },
    parameters: Schema.Struct({ orgSlug, projectSlug }),
    success: RebuildTicketIndexOutput
  }),
  defineTool("add_tickets_to_group", {
    title: "Add tickets to group",
    hints: {
      readOnly: false,
      destructive: true,
      idempotent: true,
      openWorld: false
    },
    description:
      "Add one or more tickets to a group (sprint, epic, or milestone). " +
      "Additive: existing membership is preserved, ids already in the " +
      "group are deduplicated. The most common use is putting a newly " +
      "created ticket on the active sprint — discover the active sprint " +
      "via `list_sprints` with `state: 'active'`, then call this tool " +
      "with its `id`. Sprint membership is exclusive across sprints, so " +
      "if any of the supplied tickets belong to a different sprint they " +
      "are evicted from that sprint and the eviction is reported in the " +
      "`evicted` field of the response. Adding to a completed sprint " +
      "fails with `SprintCompletedImmutable`. Returns the updated group " +
      "and the list of evictions.",
    cli: {
      command: ["groups", "add-tickets"],
      args: ["groupId"],
      summary: "Add tickets to a sprint, epic or milestone."
    },
    parameters: Schema.Struct({
      orgSlug,
      projectSlug,
      groupId,
      ticketIds: Schema.Array(TicketId).annotate({
        description: "The tickets to add."
      })
    }),
    success: UpdateGroupTicketsOutput
  }),
  defineTool("list_inbox", {
    title: "List inbox",
    hints: reads,
    description:
      "Your inbox in an org: one entry per thing for you to clear, newest " +
      "first. `kind` is `assigned` (you were assigned the ticket), " +
      "`mentioned` (someone mentioned you in a comment thread or the " +
      "description) or `updates` (a rollup of routine activity on a " +
      "ticket you follow). Each entry has the ticket, who acted last, an " +
      "`excerpt` of what was said, and `eventCount`, the events since it " +
      "was last read. `state` is `active` by default (unread and read), " +
      "or `unread` or `all`; `since` keeps entries with activity after a " +
      "time. Paginated: pass `nextCursor` back as `cursor` for older " +
      "entries. Listing never changes anything. To clear a mention, reply in " +
      "its thread with `create_comment` (`commentId` is the thread); to " +
      "clear the rest, `read_inbox_entry`. Keep `listedAt` for " +
      "`read_all_inbox`.",
    cli: {
      command: ["inbox", "list"],
      summary: "List your inbox."
    },
    parameters: Schema.Struct({
      orgSlug,
      state: Schema.optional(InboxListScope).annotate({
        description: "`active` (default), `unread` or `all`."
      }),
      since: Schema.optional(Schema.DateFromString).annotate({
        description: "Only entries with activity after this ISO time."
      }),
      cursor: Pagination.fields.cursor,
      limit: Pagination.fields.limit
    }),
    success: Schema.Struct({
      unread: Schema.Int,
      listedAt: Schema.DateFromString,
      items: Schema.Array(InboxEntry),
      nextCursor: Schema.NullOr(Schema.String)
    })
  }),
  defineTool("read_inbox_entry", {
    title: "Read inbox entry",
    hints: inboxWrite,
    description:
      "Mark one inbox entry read, for the revision you saw. An assignment " +
      "or updates entry is cleared; a mention loses its unread dot but " +
      "stays until you reply in its thread or delete it. Records that " +
      "your agent read it. Returns the entry's new state.",
    cli: {
      command: ["inbox", "read"],
      args: ["id"],
      summary: "Mark an inbox entry read."
    },
    parameters: Schema.Struct({
      orgSlug,
      id: inboxEntryId,
      revision: inboxRevision
    }),
    success: InboxEntryStatus
  }),
  defineTool("unread_inbox_entry", {
    title: "Mark inbox entry unread",
    hints: inboxWrite,
    description:
      "Put the unread dot back on an inbox entry you read, to come back " +
      "to it later. Returns the entry's new state.",
    cli: {
      command: ["inbox", "unread"],
      args: ["id"],
      summary: "Mark an inbox entry unread."
    },
    parameters: Schema.Struct({ orgSlug, id: inboxEntryId }),
    success: InboxEntryStatus
  }),
  defineTool("delete_inbox_entry", {
    title: "Delete inbox entry",
    hints: inboxWrite,
    description:
      "Clear an inbox entry by hand, for the revision you saw, without " +
      "acting on it. New activity on the same thing brings it back. " +
      "Returns the entry's new state.",
    cli: {
      command: ["inbox", "delete"],
      args: ["id"],
      summary: "Delete an inbox entry."
    },
    parameters: Schema.Struct({
      orgSlug,
      id: inboxEntryId,
      revision: inboxRevision
    }),
    success: InboxEntryStatus
  }),
  defineTool("read_all_inbox", {
    title: "Read all inbox entries",
    hints: inboxWrite,
    description:
      "Mark every unread inbox entry with activity up to `upTo` read. " +
      "Pass the `listedAt` from your last `list_inbox` so nothing newer " +
      "is cleared unseen. Returns how many entries were read.",
    cli: {
      command: ["inbox", "read-all"],
      summary: "Mark your whole inbox read."
    },
    parameters: Schema.Struct({
      orgSlug,
      upTo: Schema.DateFromString.annotate({
        description: "The `listedAt` from `list_inbox`, an ISO time."
      })
    }),
    success: Schema.Struct({ read: Schema.Int })
  })
)

export type ToolName = keyof typeof Tools.tools
