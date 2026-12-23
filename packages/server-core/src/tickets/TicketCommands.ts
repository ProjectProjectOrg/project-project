import { GroupPolicy, TicketPolicy } from "@pp/access/policies"
import { Db } from "@pp/db"
import * as schema from "@pp/db/schema"
import {
  extractAttachmentRefs,
  extractFigmaRefs,
  type BulkArchiveTicketsInput,
  type BulkDeleteTicketsInput,
  type BulkTicketsResult,
  type BulkUpdateTicketsInput,
  type GroupId,
  UnknownStatus,
  UnknownTags,
  UnknownType,
  NonMemberAssignees,
  EstimateUnitMismatch,
  RelationInvalid,
  CommentBodyInvalid,
  DEFAULT_TICKET_SORT,
  isStaleEstimate,
  listEditAdds,
  MentionInvalid,
  NotFound,
  formatMentionHref,
  TicketId,
  normalizeLineEndings,
  Validation,
  type ProjectKey,
  type Estimate,
  type SplitTicketResultInput,
  type TypeKey,
  TicketStatus,
  ProjectScope,
  ActivityActor,
  type ArchiveTicketInput,
  type DeleteTicketQuery,
  type MarkTicketInput,
  type BulkUpdateTicketsResult,
  type ClearStaleEstimatesResult,
  type SprintCompletedImmutable,
  type CreateTicketInput,
  type QuickCreateTicketInput,
  type SplitTicketInput,
  type SplitTicketResult,
  type TicketDetail,
  type TicketPosition,
  type TicketRank,
  type TicketSort,
  type TicketUpdateResult,
  type UpdateTicketInput,
  Forbidden,
  formatMovedFrom,
  planTicketMove,
  movedTicketMentionTarget,
  rewriteMentionsInMovedTicket,
  rewriteMentionsOfMovedTickets,
  Slug,
  type CurrentUser,
  type MovedTicket,
  type MoveDestination,
  type MoveMentionContext,
  type MoveTicketInput,
  type MoveTicketResult,
  isEpic,
  EstimationOff,
  HierarchyInvalid,
  TicketArchiveConflict,
  TicketChanged,
  TicketMoveRejected,
  personAssignees,
  type AgentAssigneeRefused
} from "@pp/shared"
import { and, eq, inArray, notExists, sql } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"

import * as Access from "../access/Access"
import { ticketChanges } from "../activity/changes"
import * as TicketActivity from "../activity/TicketActivity"
import * as Attachments from "../attachments/Attachments"
import { validateBodyMentionsWithLookups } from "../comments/BodyMentions"
import * as FigmaLinks from "../figma/FigmaLinks"
import * as Groups from "../groups/Groups"
import { openSprintOf, type SprintFiles } from "../groups/sprintMembership"
import { lockTickets } from "../inbox/inboxEntries"
import * as Library from "../library/Library"
import { ticketFileBody } from "../markdown/fileContent"
import type * as Markdown from "../markdown/Markdown"
import { FinishedStatuses } from "../projects/FinishedStatuses"
import * as ProjectDocs from "../projects/ProjectDocs"
import * as ProjectMembers from "../projects/ProjectMembers"
import * as Projects from "../projects/Projects"
import { readProjectDocument } from "../projects/readProjectDocument"
import { statusOrder } from "../projects/statusOrder"
import { checkAgentAssignees, startAssignedAgents } from "./AgentAssignees"
import { compareByRank, rankBetween, ranksBetween } from "./ranks"
import * as TicketDocs from "./TicketDocs"
import * as TicketDocumentLock from "./ticketDocumentLock"
import {
  validateHierarchy,
  type HierarchyLookups,
  type HierarchyNode
} from "./ticketHierarchy"
import * as TicketIndex from "./TicketIndex"
import {
  applyTicketPatch,
  clearFlagWhenFinished,
  batchChangeOf,
  breaksEpicSprintRule,
  fieldChangesOf,
  hierarchyChangeOf,
  isUnchanged,
  rebaseTicketPatch,
  revertTicketPatch,
  ticketChangeOf
} from "./ticketPatch"
import {
  indexEntryToTicket,
  requirePolicy,
  type TicketReadError
} from "./ticketPresentation"
import type { TicketProject } from "./ticketProject"
import {
  isRelated,
  markWrite,
  relationTargetFailure,
  unmarkWrites,
  validateBlockers,
  validateDuplicate,
  validateMark,
  withoutRelation,
  withRelation,
  type RelationWrite
} from "./ticketRelations"
import * as TicketView from "./TicketView"

const makeTicketId = Schema.decodeUnknownSync(TicketId)
const makeOptionalTicketId = (id: string | undefined) =>
  id === undefined ? undefined : makeTicketId(id)
const makeTicketStatus = Schema.decodeSync(TicketStatus)
const makeSlug = Schema.decodeSync(Slug)
const DEFAULT_STATUS = Schema.decodeSync(TicketStatus)("todo")
const BULK_WRITE_CONCURRENCY = 8

const hasAttachmentRefs = (document: TicketDocs.TicketDocument) =>
  extractAttachmentRefs(ticketFileBody(document.body, document.commentsRegion))
    .length > 0

const hasFigmaRefs = (document: TicketDocs.TicketDocument) =>
  extractFigmaRefs(document.body).length > 0

const requireTicketChange = (change: TicketPolicy.Change) =>
  requirePolicy((scope) => TicketPolicy.canChange(scope, change))

const requireSplit = (
  source: TicketDocs.TicketDocument,
  retained: SplitTicketResultInput,
  created: ReadonlyArray<SplitTicketResultInput>
) =>
  requirePolicy((scope) =>
    TicketPolicy.canSplit(scope, {
      source,
      retained,
      created,
      defaultStatus: DEFAULT_STATUS
    })
  )

export type TicketUpdateExpectation = Readonly<{
  body?: string
  updatedAt?: Date
}>

type TicketFieldError =
  | Validation
  | UnknownType
  | UnknownStatus
  | UnknownTags
  | NonMemberAssignees
  | AgentAssigneeRefused
  | EstimationOff
  | EstimateUnitMismatch
  | HierarchyInvalid
  | RelationInvalid

export class TicketCommands extends Context.Service<
  TicketCommands,
  Readonly<{
    quickCreate: (
      input: QuickCreateTicketInput
    ) => Effect.Effect<
      TicketDetail,
      | Forbidden
      | NotFound
      | TicketFieldError
      | MentionInvalid
      | Markdown.MarkdownError,
      ProjectScope
    >
    create: (
      input: CreateTicketInput
    ) => Effect.Effect<
      TicketDetail,
      | Forbidden
      | NotFound
      | TicketFieldError
      | MentionInvalid
      | Markdown.MarkdownError,
      ProjectScope
    >
    update: (
      id: string,
      input: UpdateTicketInput,
      sort?: TicketSort,
      expected?: TicketUpdateExpectation
    ) => Effect.Effect<
      TicketUpdateResult,
      | Forbidden
      | TicketReadError
      | TicketFieldError
      | MentionInvalid
      | TicketChanged
      | SprintCompletedImmutable,
      ProjectScope | ActivityActor
    >
    clearStaleEstimates: () => Effect.Effect<
      ClearStaleEstimatesResult,
      Forbidden | TicketReadError,
      ProjectScope | ActivityActor
    >
    split: (
      id: string,
      input: SplitTicketInput
    ) => Effect.Effect<
      SplitTicketResult,
      | TicketChanged
      | Forbidden
      | TicketReadError
      | TicketFieldError
      | MentionInvalid
      | SprintCompletedImmutable,
      ProjectScope | ActivityActor
    >
    bulkUpdate: (
      input: BulkUpdateTicketsInput
    ) => Effect.Effect<
      BulkUpdateTicketsResult,
      TicketReadError | TicketFieldError | Forbidden | SprintCompletedImmutable,
      ProjectScope | ActivityActor
    >
    bulkArchive: (
      input: BulkArchiveTicketsInput
    ) => Effect.Effect<
      BulkTicketsResult,
      | Forbidden
      | TicketArchiveConflict
      | RelationInvalid
      | TicketReadError
      | MentionInvalid
      | CommentBodyInvalid,
      ProjectScope | ActivityActor
    >
    bulkDelete: (
      input: BulkDeleteTicketsInput
    ) => Effect.Effect<
      BulkTicketsResult,
      Markdown.MarkdownError,
      ProjectScope | ActivityActor
    >
    move: (
      id: string,
      input: MoveTicketInput
    ) => Effect.Effect<
      MoveTicketResult,
      | TicketChanged
      | TicketMoveRejected
      | UnknownStatus
      | Forbidden
      | TicketReadError,
      ProjectScope | ActivityActor | CurrentUser
    >
    remove: (
      id: string,
      options?: DeleteTicketQuery
    ) => Effect.Effect<
      void,
      NotFound | Markdown.MarkdownError,
      ProjectScope | ActivityActor
    >
    archive: (
      id: string,
      input?: ArchiveTicketInput
    ) => Effect.Effect<
      TicketDetail,
      | Forbidden
      | TicketArchiveConflict
      | RelationInvalid
      | TicketReadError
      | MentionInvalid
      | CommentBodyInvalid,
      ProjectScope | ActivityActor
    >
    mark: (
      id: string,
      input: MarkTicketInput
    ) => Effect.Effect<
      TicketDetail,
      Forbidden | RelationInvalid | TicketReadError,
      ProjectScope | ActivityActor
    >
    unmark: (
      id: string,
      input: MarkTicketInput
    ) => Effect.Effect<
      TicketDetail,
      Forbidden | TicketReadError,
      ProjectScope | ActivityActor
    >
    unarchive: (
      id: string
    ) => Effect.Effect<
      TicketDetail,
      Forbidden | TicketArchiveConflict | TicketReadError,
      ProjectScope | ActivityActor
    >
  }>
>()("@pp/server-core/tickets/TicketCommands") {}

const make = Effect.gen(function* () {
  const ticketDocs = yield* TicketDocs.TicketDocs
  const finishedStatuses = yield* FinishedStatuses
  const ticketActivity = yield* TicketActivity.TicketActivity
  const { withTicketDocumentLock, withTicketWriteLocks } =
    yield* TicketDocumentLock.TicketDocumentLock
  const projects = yield* Projects.Projects
  const projectMembers = yield* ProjectMembers.ProjectMembers
  const projectDocs = yield* ProjectDocs.ProjectDocs
  const ticketIndex = yield* TicketIndex.TicketIndex
  const groups = yield* Groups.Groups
  const db = yield* Db
  const attachments = yield* Attachments.Attachments
  const access = yield* Access.Access
  const figmaLinks = yield* FigmaLinks.FigmaLinks
  const library = yield* Library.Library
  const { withTicketRelationsLock, withTicketRanksLock } =
    yield* TicketDocumentLock.TicketDocumentLock

  const withRanksLock = <A, E, R>(
    project: Readonly<{ orgSlug: string; slug: string }>,
    effect: Effect.Effect<A, E, R>
  ) => withTicketRanksLock(project.orgSlug, project.slug, effect)

  const withRelationsLock = <A, E, R>(
    project: TicketProject,
    effect: Effect.Effect<A, E, R>
  ) => withTicketRelationsLock(project.orgSlug, project.slug, effect)

  const validateRelationTargets = (
    project: TicketProject,
    ticket: TicketId | null,
    targets: ReadonlyArray<TicketId>
  ) =>
    targets.length === 0
      ? Effect.void
      : ticketIndex.existingIds(project, targets).pipe(
          Effect.flatMap((existing) => {
            const failure = relationTargetFailure(ticket, targets, existing)
            return failure === null ? Effect.void : Effect.fail(failure)
          })
        )

  const validateOwnedRelations = (
    project: TicketProject,
    ticket: TicketId,
    input: Readonly<{
      blockedBy?: ReadonlyArray<TicketId>
      relatedTo?: ReadonlyArray<TicketId>
    }>
  ) =>
    Effect.gen(function* () {
      yield* validateRelationTargets(project, ticket, [
        ...(input.blockedBy ?? []),
        ...(input.relatedTo ?? [])
      ])
      const blockers = input.blockedBy ?? []
      const failure =
        blockers.length === 0
          ? null
          : validateBlockers(
              yield* ticketIndex.relationEdges(project),
              ticket,
              blockers
            )
      yield* failure === null ? Effect.void : Effect.fail(failure)
    })

  const { gitView, detailOf, readTicket, withMissingAttachments } =
    yield* TicketView.TicketView

  const validateTagsExist = (
    projectId: string,
    requested: ReadonlyArray<string>
  ) =>
    Effect.gen(function* () {
      if (requested.length === 0) return
      const rows = yield* db.query.projectTag
        .findMany({
          columns: { name: true },
          where: { projectId }
        })
        .pipe(Effect.orDie)
      const known = new Set<string>(rows.map((r) => r.name))
      const missing = requested.filter((name) => !known.has(name))
      if (missing.length > 0) {
        return yield* new UnknownTags({ tags: missing })
      }
    })

  const validateStatusExists = (projectId: string, requested: TicketStatus) =>
    Effect.gen(function* () {
      const rows = yield* db.query.projectStatus
        .findMany({
          columns: { slug: true },
          where: { projectId }
        })
        .pipe(Effect.orDie)
      const known = new Set<string>(rows.map((r) => r.slug))
      if (!known.has(requested)) {
        return yield* new UnknownStatus({ status: requested })
      }
    })

  const validateEstimate = Effect.fnUntraced(function* (
    scope: ProjectScope["Service"],
    estimate: Estimate | null | undefined
  ) {
    if (estimate === undefined || estimate === null) return
    const { estimation } = yield* readProjectDocument({
      db,
      docs: projectDocs,
      project: scope
    })
    if (estimation === "off") {
      return yield* new EstimationOff()
    }
    if (estimate.unit !== estimation) {
      return yield* new EstimateUnitMismatch({
        unit: estimate.unit,
        estimation
      })
    }
  })

  const validateBody = (
    body: string,
    project: TicketProject,
    previousBody = ""
  ) =>
    validateBodyMentionsWithLookups(
      body,
      {
        existingTicketIds: (ticketIds) =>
          ticketIndex.mentionableIds(project, ticketIds),
        memberIds: () => projectMembers.memberIds()
      },
      previousBody
    )

  const validateAssigneesAreMembers = (assignees: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const people = personAssignees(assignees)
      const members = yield* projectMembers.memberIds()
      const invalid = people.filter((id) => !members.has(id))
      if (invalid.length > 0) {
        return yield* new NonMemberAssignees({ userIds: invalid })
      }
    })

  const validateAssigneeChange = (
    userId: string,
    before: ReadonlyArray<string>,
    after: ReadonlyArray<string>
  ) =>
    Effect.gen(function* () {
      const startsAgents = yield* checkAgentAssignees(userId, before, after)
      const newcomers = after.filter((id) => !before.includes(id))
      if (newcomers.length > 0) yield* validateAssigneesAreMembers(newcomers)
      return startsAgents
    })

  const hierarchyLookups = (project: TicketProject, viewerId: string) => {
    const found = new Map<TicketId, HierarchyNode | undefined>()
    return {
      find: (id) =>
        found.has(id)
          ? Effect.succeed(found.get(id))
          : ticketIndex.list(project, [id]).pipe(
              Effect.map(
                ([entry]) =>
                  entry && { ...entry, parent: entry.parent?.id ?? null }
              ),
              Effect.tap((entry) => Effect.sync(() => found.set(id, entry)))
            ),
      hasChildren: (id) => hasChildren(project, viewerId, id)
    } satisfies HierarchyLookups
  }

  const validateNewParent = (
    project: TicketProject,
    viewerId: string,
    type: TypeKey | null,
    parent: TicketId | undefined
  ) =>
    validateHierarchy(hierarchyLookups(project, viewerId), {
      id: null,
      fromType: null,
      type,
      parent,
      parentChanged: parent !== undefined
    })

  const childIds = (project: TicketProject, viewerId: string, id: string) =>
    Effect.forEach(
      [false, true],
      (archived) =>
        Effect.gen(function* () {
          const filter = { parent: [makeTicketId(id)], archived }
          const { total } = yield* ticketIndex.count(project, filter, {
            viewerId
          })
          if (total === 0) return []
          const entries = yield* ticketIndex.query(
            project,
            { ...filter, sort: DEFAULT_TICKET_SORT },
            { viewerId, limit: total }
          )
          return entries.map(({ entry }) => entry.id)
        }),
      { concurrency: 2 }
    ).pipe(Effect.map((pages) => pages.flat()))

  const hasChildren = (project: TicketProject, viewerId: string, id: string) =>
    Effect.forEach(
      [false, true],
      (archived) =>
        ticketIndex.count(
          project,
          { parent: [makeTicketId(id)], archived },
          { viewerId }
        ),
      { concurrency: 2 }
    ).pipe(Effect.map((counts) => counts.some(({ total }) => total > 0)))

  const writeWithIdAllocation = (
    project: TicketProject,
    projectKey: ProjectKey,
    buildDocument: (id: TicketId) => TicketDocs.TicketDocument,
    onFileWritten?: (document: TicketDocs.TicketDocument) => void
  ) =>
    Effect.gen(function* () {
      while (true) {
        const candidate = makeTicketId(
          `${projectKey}-${yield* ticketIndex.reserveTicketNumber(project)}`
        )
        const document = buildDocument(candidate)
        const result = yield* ticketDocs
          .create(project.orgSlug, project.slug, document, (created) =>
            Effect.sync(() => onFileWritten?.(created)).pipe(
              Effect.andThen(
                Effect.all(
                  [
                    attachments.reconcile(
                      project.orgSlug,
                      project.slug,
                      { kind: "ticket", id: created.id },
                      ticketFileBody(created.body, created.commentsRegion)
                    ),
                    figmaLinks.reconcileTicket(
                      project.orgSlug,
                      project.slug,
                      created.id,
                      created.title,
                      created.body
                    )
                  ],
                  { concurrency: 2, discard: true }
                )
              ),
              Effect.andThen(ticketIndex.upsertTicket(project, created))
            )
          )
          .pipe(
            Effect.map(() => "ok" as const),
            Effect.catchTag("TicketIdTaken", () =>
              Effect.succeed("retry" as const)
            )
          )
        if (result === "ok") return document
      }
    })

  const reconcileBodyLinks = (
    project: TicketProject,
    previous: TicketDocs.TicketDocument,
    document: TicketDocs.TicketDocument
  ) => {
    const either = (has: (document: TicketDocs.TicketDocument) => boolean) =>
      has(previous) || has(document)
    return Effect.all(
      [
        either(hasAttachmentRefs)
          ? ticketActivity
              .descriptionSnapshotTexts(project, document.id)
              .pipe(
                Effect.flatMap((snapshots) =>
                  attachments.reconcile(
                    project.orgSlug,
                    project.slug,
                    { kind: "ticket", id: document.id },
                    [
                      ticketFileBody(document.body, document.commentsRegion),
                      ...snapshots
                    ].join("\n\n")
                  )
                )
              )
          : Effect.void,
        either(hasFigmaRefs)
          ? figmaLinks.reconcileTicket(
              project.orgSlug,
              project.slug,
              document.id,
              document.title,
              document.body
            )
          : Effect.void
      ],
      { concurrency: 2, discard: true }
    )
  }

  const rankAtTop = (project: TicketProject) =>
    ticketIndex
      .topRank(project)
      .pipe(Effect.map((upper) => rankBetween({ lower: null, upper })))

  const writeAt = (
    project: TicketProject,
    projectKey: ProjectKey,
    position: TicketPosition | undefined,
    buildDocument: (id: TicketId, rank: TicketRank) => TicketDocs.TicketDocument
  ) =>
    withRanksLock(
      project,
      (position === undefined
        ? rankAtTop(project)
        : rankAt(project, "", position)
      ).pipe(
        Effect.flatMap((rank) =>
          writeWithIdAllocation(project, projectKey, (id) =>
            buildDocument(id, rank)
          )
        )
      )
    )

  const rankAt = (
    project: TicketProject,
    ticketId: string,
    position: TicketPosition
  ) =>
    Effect.gen(function* () {
      const [anchor, side] =
        "after" in position
          ? ([position.after, "after"] as const)
          : ([position.before, "before"] as const)
      if (anchor === ticketId) {
        return yield* new Validation({ reason: "position_is_self" })
      }
      const gap = yield* ticketIndex.rankGap(project, anchor, side, ticketId)
      if (gap === null) return yield* new NotFound()
      return rankBetween(gap)
    })

  const ranksAt = Effect.fnUntraced(function* (
    project: TicketProject,
    tickets: ReadonlyArray<TicketDocs.TicketDocument>,
    position: TicketPosition
  ) {
    const [anchor, side] =
      "after" in position
        ? ([position.after, "after"] as const)
        : ([position.before, "before"] as const)
    if (tickets.some((ticket) => ticket.id === anchor)) {
      return yield* new Validation({ reason: "position_is_self" })
    }
    const ordered = tickets.toSorted(compareByRank)
    const gap = yield* ticketIndex.rankGap(project, anchor, side, ordered[0].id)
    if (gap === null) return yield* new NotFound()
    const ranks = ranksBetween(gap, ordered.length)
    return new Map(ordered.map((ticket, index) => [ticket.id, ranks[index]]))
  })

  const expansionFor = (project: TicketProject, type: TypeKey | null) =>
    type === null
      ? Effect.succeed(null)
      : library.expandForCreate(project.orgSlug, project.slug, type)

  const validateTypesExist = (
    project: TicketProject,
    types: ReadonlyArray<TypeKey | null>
  ) => {
    const wanted = types.filter((type) => type !== null)
    if (wanted.length === 0) return Effect.void
    return library.typeKeys(project.orgSlug, project.slug).pipe(
      Effect.flatMap((known) => {
        const unknown = wanted.find((type) => !known.has(type))
        return unknown === undefined
          ? Effect.void
          : Effect.fail(new UnknownType({ key: unknown }))
      })
    )
  }

  const bodyAfterTypeChange = (project: TicketProject, type: TypeKey | null) =>
    type === null
      ? Effect.succeed((body: string) => body)
      : Effect.all(
          [
            library.expandForCreate(project.orgSlug, project.slug, type),
            library.untouchedBodyCheck(project.orgSlug, project.slug)
          ],
          { concurrency: 2 }
        ).pipe(
          Effect.map(
            ([expansion, isUntouched]) =>
              (body: string) =>
                isUntouched(body) ? expansion.body : body
          )
        )

  const quickCreate = Effect.fn("TicketCommands.quickCreate")(function* (
    input: QuickCreateTicketInput
  ) {
    const scope = yield* ProjectScope
    const { userId: ownerId, projectId } = scope
    yield* requireTicketChange({
      content: false,
      status: input.status !== undefined && input.status !== DEFAULT_STATUS,
      assignees: false
    })
    const type = input.type ?? null
    const [, expansion, projectKey, view] = yield* Effect.all(
      [
        input.status === undefined
          ? Effect.void
          : validateStatusExists(projectId, input.status),
        expansionFor(scope, type),
        projects.key(),
        gitView
      ],
      { concurrency: "unbounded" }
    )
    const tags = expansion?.tags ?? []
    const body = expansion?.body ?? ""
    yield* Effect.all(
      [
        validateTagsExist(projectId, tags),
        body === "" ? Effect.void : validateBody(body, scope),
        validateNewParent(scope, ownerId, type, input.parent)
      ],
      { concurrency: "unbounded", discard: true }
    )
    const now = yield* DateTime.nowAsDate
    const document = yield* writeAt(
      scope,
      projectKey,
      input.position,
      (id, rank) => ({
        id,
        title: input.title,
        status: input.status ?? DEFAULT_STATUS,
        type,
        priority: expansion?.priority ?? "med",
        rank,
        tags: [...tags],
        branch: null,
        pr: null,
        prState: null,
        lastTransitionedPr: null,
        assignees: [],
        parent: input.parent,
        archivedAt: null,
        createdBy: ownerId,
        createdAt: now,
        updatedBy: ownerId,
        updatedAt: now,
        body,
        commentsRegion: ""
      })
    )
    return yield* detailOf(document, view)
  })

  const create = Effect.fn("TicketCommands.create")(function* (
    input: CreateTicketInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug, userId: ownerId, projectId } = scope
    yield* requireTicketChange({
      content: false,
      status: input.status !== undefined && input.status !== DEFAULT_STATUS,
      assignees: (input.assignees ?? []).length > 0,
      due: input.due !== undefined && input.due !== null
    })
    const type = input.type ?? null
    const [, startsAgents, , expansion, projectKey, view] = yield* Effect.all(
      [
        input.status === undefined
          ? Effect.void
          : validateStatusExists(projectId, input.status),
        validateAssigneeChange(ownerId, [], input.assignees ?? []),
        validateEstimate(scope, input.estimate),
        expansionFor(scope, type),
        projects.key(),
        gitView
      ],
      { concurrency: "unbounded" }
    )
    const tags = input.tags ?? expansion?.tags ?? []
    const [, body] = yield* Effect.all(
      [
        validateTagsExist(projectId, tags),
        library.syncedResolver(orgSlug, slug).pipe(
          Effect.flatMap((resolveSynced) =>
            resolveSynced(
              normalizeLineEndings(input.body ?? expansion?.body ?? "")
            )
          ),
          Effect.tap((body) =>
            body === "" ? Effect.void : validateBody(body, scope)
          )
        ),
        validateNewParent(scope, ownerId, type, input.parent),
        validateRelationTargets(scope, null, [
          ...(input.blockedBy ?? []),
          ...(input.relatedTo ?? [])
        ])
      ],
      { concurrency: "unbounded" }
    )
    const now = yield* DateTime.nowAsDate
    const document = yield* writeAt(
      scope,
      projectKey,
      undefined,
      (id, rank) => ({
        id,
        title: input.title,
        status: input.status ?? DEFAULT_STATUS,
        type,
        priority: input.priority ?? expansion?.priority ?? "med",
        rank,
        ...(input.estimate ? { estimate: input.estimate } : {}),
        ...(input.due ? { due: input.due } : {}),
        tags: [...tags],
        branch: null,
        pr: null,
        prState: null,
        lastTransitionedPr: null,
        assignees: input.assignees !== undefined ? [...input.assignees] : [],
        parent: input.parent,
        blockedBy: input.blockedBy?.length
          ? [...new Set(input.blockedBy)]
          : undefined,
        relatedTo: input.relatedTo?.length
          ? [...new Set(input.relatedTo)]
          : undefined,
        archivedAt: null,
        createdBy: ownerId,
        createdAt: now,
        updatedBy: ownerId,
        updatedAt: now,
        body,
        commentsRegion: ""
      })
    )
    if (startsAgents) yield* startAssignedAgents(document.id)
    return yield* detailOf(document, view)
  })

  const update = Effect.fn("TicketCommands.update")(function* (
    id: string,
    input: UpdateTicketInput,
    sort?: TicketSort,
    expected?: TicketUpdateExpectation
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug, userId, projectId } = scope
    const { sprint, ...fields } = input
    const touchesTicket = Object.keys(fields).length > 0
    const readsProjectDocument =
      input.estimate !== undefined && input.estimate !== null
    yield* Effect.all(
      [
        validateEstimate(scope, input.estimate),
        sort?.key === "estimate" && !readsProjectDocument
          ? readProjectDocument({ db, docs: projectDocs, project: scope })
          : Effect.void
      ],
      { concurrency: 2, discard: true }
    )
    const changesRelations =
      input.blockedBy !== undefined || input.relatedTo !== undefined
    const resolveSynced = yield* library.syncedResolver(orgSlug, slug)
    const locked = withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        if (changesRelations) {
          yield* validateOwnedRelations(scope, makeTicketId(id), input)
        }
        const [, , view, , body, rank] = yield* Effect.all(
          [
            input.status === undefined
              ? Effect.void
              : validateStatusExists(projectId, input.status),
            input.tags === undefined
              ? Effect.void
              : validateTagsExist(projectId, listEditAdds(input.tags)),
            gitView,
            input.flag?.reason === undefined
              ? Effect.void
              : validateBody(input.flag.reason, scope),
            input.body === undefined
              ? Effect.succeed(undefined)
              : resolveSynced(normalizeLineEndings(input.body)),
            input.position === undefined
              ? Effect.succeed(undefined)
              : rankAt(scope, id, input.position)
          ],
          { concurrency: "unbounded" }
        )

        let bodyChanged = input.body !== undefined
        let previous: TicketDocs.TicketDocument | undefined
        let startsAgents = false
        const checkExpected = Effect.fnUntraced(function* (
          existing: TicketDocs.TicketDocument
        ) {
          if (
            expected?.updatedAt !== undefined &&
            existing.updatedAt.getTime() !== expected.updatedAt.getTime()
          ) {
            return yield* new TicketChanged({ kind: "updated_since_read" })
          }
          if (
            expected?.body !== undefined &&
            (yield* resolveSynced(existing.body)) !== expected.body
          ) {
            return yield* new TicketChanged({ kind: "body_changed" })
          }
        })
        const write = (sprints: SprintFiles | null) =>
          ticketDocs.update(
            orgSlug,
            slug,
            id,
            (existing) =>
              Effect.gen(function* () {
                previous = existing
                yield* checkExpected(existing)
                if (body !== undefined)
                  yield* validateBody(body, scope, existing.body)
                const nextSprint =
                  sprint === undefined || sprints === null
                    ? existing.sprint
                    : (sprint ?? undefined)
                if (
                  existing.sprint !== undefined &&
                  existing.sprint !== nextSprint
                ) {
                  yield* requirePolicy((scope) =>
                    GroupPolicy.can(scope, "sprint", "remove_ticket")
                  )
                }
                if (!touchesTicket) {
                  const next =
                    nextSprint === existing.sprint
                      ? existing
                      : { ...existing, sprint: nextSprint }
                  if (
                    sprints !== null &&
                    breaksEpicSprintRule(existing, next, sprints)
                  ) {
                    return yield* new HierarchyInvalid({
                      kind: "epic_in_sprint"
                    })
                  }
                  return next
                }
                const now = yield* DateTime.nowAsDate
                const patched = {
                  ...applyTicketPatch(
                    existing,
                    { ...input, body },
                    userId,
                    now
                  ),
                  rank: rank ?? existing.rank,
                  sprint: nextSprint
                }
                yield* requireTicketChange(ticketChangeOf(existing, patched))
                const retyped =
                  patched.type === existing.type
                    ? null
                    : yield* bodyAfterTypeChange(scope, patched.type)
                const next =
                  retyped === null || input.body !== undefined
                    ? patched
                    : { ...patched, body: retyped(existing.body) }
                if (next.body !== existing.body) bodyChanged = true
                if (input.assignees !== undefined) {
                  startsAgents = yield* validateAssigneeChange(
                    userId,
                    existing.assignees,
                    next.assignees
                  )
                }
                yield* validateHierarchy(
                  hierarchyLookups(scope, userId),
                  hierarchyChangeOf(existing, next)
                )
                if (
                  sprints !== null &&
                  breaksEpicSprintRule(existing, next, sprints)
                ) {
                  return yield* new HierarchyInvalid({ kind: "epic_in_sprint" })
                }
                return next
              }),
            (next) =>
              (!bodyChanged
                ? Effect.void
                : reconcileBodyLinks(scope, previous ?? next, next)
              ).pipe(Effect.andThen(ticketIndex.upsertTicket(scope, next)))
          )
        const next =
          sprint === undefined && input.type === undefined
            ? yield* write(null)
            : yield* groups.withSprints((sprints) =>
                Effect.gen(function* () {
                  if (sprint !== undefined && sprint !== null) {
                    yield* groups.ensureSprintAssignable([sprint])
                  }
                  return yield* write(sprints)
                })
              )

        const [detail, orderKey, entries] = yield* Effect.all(
          [
            detailOf(next, view).pipe(
              Effect.flatMap((detail) =>
                withMissingAttachments(orgSlug, detail, next.commentsRegion)
              )
            ),
            sort === undefined
              ? Effect.succeed(null)
              : ticketIndex.orderKeyFor(scope, id, sort),
            ticketIndex.list(scope, [id])
          ],
          { concurrency: "unbounded" }
        )
        const entry = entries[0]
        const ticket =
          entry === undefined
            ? detail
            : {
                ...detail,
                subTicketCount: entry.subTicketCount,
                subTicketDoneCount: entry.subTicketDoneCount,
                openBlockerCount: entry.openBlockerCount,
                openBlockingCount: entry.openBlockingCount,
                relatedCount: entry.relatedCount,
                duplicateCount: entry.duplicateCount,
                links: entry.links
              }
        if (startsAgents) yield* startAssignedAgents(id)
        return { ticket, orderKey }
      })
    )
    const related = changesRelations ? withRelationsLock(scope, locked) : locked
    return yield* input.position === undefined
      ? related
      : withRanksLock(scope, related)
  })

  const clearStaleEstimates = Effect.fn("TicketCommands.clearStaleEstimates")(
    function* () {
      const scope = yield* ProjectScope
      yield* requireTicketChange({ content: true })
      const { estimation } = yield* readProjectDocument({
        db,
        docs: projectDocs,
        project: scope
      })
      const batches = yield* Effect.forEach([false, true], (archived) =>
        Effect.gen(function* () {
          const query = { estimate: ["stale" as const], archived }
          const { total } = yield* ticketIndex.count(scope, query, {
            viewerId: scope.userId
          })
          if (total === 0) return []
          return yield* ticketIndex.query(
            scope,
            { ...query, sort: DEFAULT_TICKET_SORT },
            { viewerId: scope.userId, limit: total }
          )
        })
      )
      const stale = batches.flat()
      let cleared = 0
      yield* Effect.forEach(
        stale,
        ({ entry }) =>
          withTicketDocumentLock(
            scope.orgSlug,
            scope.slug,
            entry.id,
            Effect.gen(function* () {
              let changed = false
              yield* ticketDocs.update(
                scope.orgSlug,
                scope.slug,
                entry.id,
                Effect.fnUntraced(function* (current) {
                  const latest = yield* projectDocs.read(
                    scope.orgSlug,
                    scope.slug
                  )
                  if (
                    latest.estimation !== estimation ||
                    !isStaleEstimate(
                      current.estimate ?? null,
                      latest.estimation
                    )
                  )
                    return current
                  changed = true
                  return {
                    ...current,
                    estimate: undefined,
                    updatedBy: scope.userId,
                    updatedAt: yield* DateTime.nowAsDate
                  }
                }),
                (next) => ticketIndex.upsertTicket(scope, next)
              )
              if (changed) cleared++
            })
          ),
        { concurrency: 4, discard: true }
      )
      return { cleared }
    }
  )

  const restoreTicket = (
    project: TicketProject,
    id: string,
    original: TicketDocs.TicketDocument
  ) =>
    ticketDocs
      .update(
        project.orgSlug,
        project.slug,
        id,
        (current) => Effect.succeed({ ...original, sprint: current.sprint }),
        (next) => ticketIndex.upsertTicket(project, next),
        { silent: true }
      )
      .pipe(Effect.asVoid)

  const removeTicketFile = (
    project: TicketProject,
    id: string,
    options?: TicketDocs.TicketRemoveOptions
  ) =>
    ticketDocs.remove(
      project.orgSlug,
      project.slug,
      id,
      Effect.all(
        [
          attachments.reconcile(
            project.orgSlug,
            project.slug,
            { kind: "ticket", id },
            ""
          ),
          figmaLinks.reconcileTicket(project.orgSlug, project.slug, id, "", "")
        ],
        { concurrency: 2, discard: true }
      ).pipe(Effect.andThen(ticketIndex.deleteTicket(project, id))),
      options
    )

  const discardSplitResult = (
    project: TicketProject,
    document: TicketDocs.TicketDocument,
    options?: TicketDocs.TicketRemoveOptions
  ) =>
    removeTicketFile(project, document.id, options).pipe(
      Effect.andThen(
        ticketActivity.removeTicket(project.orgSlug, project.slug, document.id)
      ),
      Effect.ignore
    )

  const restoreSplitDocuments = (
    project: TicketProject,
    id: string,
    original: TicketDocs.TicketDocument,
    created: ReadonlyArray<TicketDocs.TicketDocument>
  ) =>
    Effect.forEach(
      created,
      (document) => discardSplitResult(project, document),
      { discard: true }
    ).pipe(Effect.andThen(restoreTicket(project, id, original)))

  const split = Effect.fn("TicketCommands.split")(function* (
    id: string,
    input: SplitTicketInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug, userId, projectId } = scope
    const [retainedInput, ...newInputs] = input.results
    if (retainedInput === undefined || newInputs.length === 0) {
      return yield* new Validation({ reason: "split_needs_two_results" })
    }

    const projectKey = yield* projects.key()
    const view = yield* gitView
    const source = yield* readTicket(scope, id)
    yield* requireSplit(source, retainedInput, newInputs)

    const startsAgents = yield* Effect.forEach(input.results, (result, index) =>
      validateAssigneeChange(
        userId,
        index === 0 ? source.assignees : [],
        result.assignees
      )
    )
    let retainedStartsAgents = false
    yield* Effect.forEach(
      [...new Set(input.results.map((result) => result.status))],
      (status) => validateStatusExists(projectId, status),
      { discard: true }
    )

    const originalId = makeTicketId(id)
    if (
      input.results.some((result) => isEpic(result) && result.sprintId !== null)
    ) {
      return yield* new HierarchyInvalid({ kind: "epic_in_sprint" })
    }
    const originalSprintId = openSprintOf(
      new Map(
        (yield* groups.documents()).map((group) => [group.id, group] as const)
      ),
      source.sprint
    )
    const retainedMoves = retainedInput.sprintId !== originalSprintId
    if (source.sprint !== undefined && retainedMoves) {
      yield* requirePolicy((scope) =>
        GroupPolicy.can(scope, "sprint", "remove_ticket")
      )
    }
    const sprintTargets = [
      retainedMoves ? retainedInput.sprintId : null,
      ...newInputs.map((result) =>
        result.sprintId === originalSprintId ? null : result.sprintId
      )
    ].filter((sprintId) => sprintId !== null)
    if (sprintTargets.length > 0) {
      yield* groups.ensureSprintAssignable(sprintTargets)
    }
    const written = yield* withRanksLock(
      scope,
      withTicketDocumentLock(
        orgSlug,
        slug,
        id,
        Effect.gen(function* () {
          const original = yield* ticketDocs.read(orgSlug, slug, id)
          yield* requireSplit(original, retainedInput, newInputs)
          retainedStartsAgents = yield* validateAssigneeChange(
            userId,
            original.assignees,
            retainedInput.assignees
          )
          yield* validateTypesExist(
            scope,
            input.results
              .map((result) => result.type)
              .filter((type) => type !== original.type)
          )
          yield* validateHierarchy(hierarchyLookups(scope, userId), {
            id: original.id,
            fromType: original.type,
            type: retainedInput.type,
            parent: original.parent,
            parentChanged: false
          })
          const now = yield* DateTime.nowAsDate
          const gap = yield* ticketIndex.rankGap(scope, id, "after", id)
          const ranks = ranksBetween(
            gap ?? { lower: original.rank, upper: null },
            newInputs.length
          )
          const persisted: Array<TicketDocs.TicketDocument> = []

          const run = Effect.gen(function* () {
            const createdDocuments: Array<TicketDocs.TicketDocument> = []
            for (const [index, result] of newInputs.entries()) {
              createdDocuments.push(
                yield* writeWithIdAllocation(
                  scope,
                  projectKey,
                  (newId) => ({
                    id: newId,
                    title: result.title,
                    status: result.status,
                    type: result.type,
                    priority: result.priority,
                    rank: ranks[index],
                    due: original.due,
                    tags: original.tags,
                    branch: null,
                    branchAutoLinkDisabled: true,
                    pr: null,
                    prState: null,
                    lastTransitionedPr: null,
                    splitFrom: originalId,
                    parent: isEpic(result) ? undefined : original.parent,
                    assignees: [...result.assignees],
                    archivedAt: original.archivedAt,
                    createdBy: userId,
                    createdAt: now,
                    updatedBy: userId,
                    updatedAt: now,
                    body: `Split from [${originalId}](${formatMentionHref("ticket", originalId)})
`,
                    commentsRegion: ""
                  }),
                  (document) => persisted.push(document)
                )
              )
            }

            const retained = yield* ticketDocs.update(
              orgSlug,
              slug,
              id,
              (existing) =>
                Effect.succeed({
                  ...existing,
                  title: retainedInput.title,
                  type: retainedInput.type,
                  status: retainedInput.status,
                  priority: retainedInput.priority,
                  assignees: [...retainedInput.assignees],
                  updatedBy: userId,
                  updatedAt: now
                }),
              (next) => ticketIndex.upsertTicket(scope, next),
              { silent: true }
            )

            return { original, retained, createdDocuments }
          })

          return yield* run.pipe(
            Effect.onError(() =>
              restoreSplitDocuments(scope, id, original, persisted).pipe(
                Effect.ignoreCause
              )
            )
          )
        })
      )
    )

    const sprintAssignments = [
      ...(retainedMoves
        ? [
            {
              ticketId: originalId,
              sprintId: retainedInput.sprintId,
              from: source.sprint ?? null
            }
          ]
        : []),
      ...written.createdDocuments.map((document, index) => ({
        ticketId: document.id,
        sprintId: newInputs[index].sprintId,
        from: null
      }))
    ]
    yield* Effect.forEach(
      sprintAssignments,
      ({ ticketId, sprintId, from }) =>
        groups.setSprintMembership(ticketId, sprintId, { from }),
      { discard: true }
    ).pipe(
      Effect.onError(() =>
        Effect.forEach(
          written.createdDocuments,
          (document) =>
            groups
              .setSprintMembership(document.id, null)
              .pipe(
                Effect.catchCause((cause) =>
                  Effect.logError("split: sprint rollback failed", cause)
                )
              ),
          { discard: true }
        ).pipe(
          Effect.andThen(
            retainedMoves
              ? groups
                  .withSprints(() =>
                    ticketDocs.update(
                      orgSlug,
                      slug,
                      originalId,
                      (current) =>
                        Effect.succeed(
                          current.sprint ===
                            (retainedInput.sprintId ?? undefined)
                            ? { ...current, sprint: written.original.sprint }
                            : current
                        ),
                      (next) => ticketIndex.upsertTicket(scope, next),
                      { silent: true }
                    )
                  )
                  .pipe(
                    Effect.catchCause((cause) =>
                      Effect.logError("split: sprint rollback failed", cause)
                    )
                  )
              : Effect.void
          ),
          Effect.andThen(
            restoreSplitDocuments(
              scope,
              id,
              written.original,
              written.createdDocuments
            ).pipe(
              Effect.catchCause((cause) =>
                Effect.logError("split: ticket rollback failed", cause)
              )
            )
          )
        )
      )
    )

    const finished = yield* finishedStatuses.forProject(orgSlug, slug)
    yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      ticketActivity.record(
        orgSlug,
        slug,
        {
          kind: "ticket",
          id,
          content: TicketDocs.ticketFileContent(written.retained)
        },
        [
          ...ticketChanges(written.original, written.retained),
          {
            kind: "split" as const,
            into: written.createdDocuments.map((document) => document.id)
          }
        ].map((change) => ({ ticketId: written.retained.id, change })),
        null,
        Effect.void,
        [],
        { finished, statusBefore: written.original.status }
      )
    )
    yield* Effect.forEach(
      [
        ...(retainedStartsAgents ? [written.retained.id] : []),
        ...written.createdDocuments.flatMap((document, index) =>
          startsAgents[index + 1] ? [document.id] : []
        )
      ],
      startAssignedAgents,
      { discard: true }
    )

    return yield* Effect.all(
      {
        retained: detailOf(written.retained, view),
        created: Effect.forEach(
          written.createdDocuments,
          (document) => detailOf(document, view),
          { concurrency: 8 }
        )
      },
      { concurrency: 2 }
    )
  })

  const moveDestinationOf = Effect.fnUntraced(function* (
    source: ProjectScope["Service"],
    destination: ProjectScope["Service"]
  ) {
    const [
      statuses,
      types,
      tags,
      memberIds,
      sourceDoc,
      destinationDoc,
      projectKey
    ] = yield* Effect.all(
      [
        db
          .select({ slug: schema.projectStatus.slug })
          .from(schema.projectStatus)
          .where(eq(schema.projectStatus.projectId, destination.projectId))
          .orderBy(...statusOrder)
          .pipe(Effect.orDie),
        library.typeKeys(destination.orgSlug, destination.slug),
        db.query.projectTag
          .findMany({
            columns: { name: true },
            where: { projectId: destination.projectId }
          })
          .pipe(Effect.orDie),
        projectMembers.memberIds(),
        readProjectDocument({ db, docs: projectDocs, project: source }),
        readProjectDocument({ db, docs: projectDocs, project: destination }),
        projects.key()
      ],
      { concurrency: 7 }
    ).pipe(Effect.provideService(ProjectScope, destination))
    const sameRepository =
      sourceDoc.github !== null &&
      destinationDoc.github !== null &&
      sourceDoc.github.repoOwner.toLowerCase() ===
        destinationDoc.github.repoOwner.toLowerCase() &&
      sourceDoc.github.repoName.toLowerCase() ===
        destinationDoc.github.repoName.toLowerCase()
    return {
      projectKey,
      sameRepository,
      plan: {
        statuses: statuses.map((row) => row.slug),
        types,
        tags: tags.map((row) => row.name),
        memberIds,
        estimation: destinationDoc.estimation
      } satisfies MoveDestination
    }
  })

  const reserveFreeTicketId = (
    project: TicketProject,
    projectKey: ProjectKey
  ) =>
    Effect.gen(function* () {
      while (true) {
        const candidate = makeTicketId(
          `${projectKey}-${yield* ticketIndex.reserveTicketNumber(project)}`
        )
        const taken = yield* ticketDocs
          .readRaw(project.orgSlug, project.slug, candidate)
          .pipe(
            Effect.as(true),
            Effect.catchTag("NotFound", () => Effect.succeed(false))
          )
        if (!taken) return candidate
      }
    })

  const withoutGitLink = (document: TicketDocs.TicketDocument) => ({
    ...document,
    branch: null,
    branchAutoLinkDisabled: undefined,
    pr: null,
    prState: null,
    prDraft: undefined,
    prBase: undefined,
    lastTransitionedPr: null,
    stack: undefined,
    ignoredBranches: undefined
  })

  const rehomeTicketRows = (
    source: TicketProject,
    destination: TicketProject,
    moved: ReadonlyArray<MovedTicket>,
    mentions: MoveMentionContext,
    historyHashes: ReadonlyMap<string, string>
  ) =>
    db
      .transaction(() =>
        lockTickets(
          db,
          source.projectId,
          moved.map(({ from }) => from)
        ).pipe(
          Effect.andThen(
            Effect.forEach(
              moved,
              ({ from, to }) =>
                Effect.gen(function* () {
                  const target = {
                    projectId: destination.projectId,
                    ticketId: to
                  }
                  const tracked = yield* db
                    .select({
                      id: schema.projectImportReference.id,
                      kind: schema.projectImportReference.kind,
                      target: schema.projectImportReference.target
                    })
                    .from(schema.projectImportReference)
                    .where(
                      and(
                        eq(
                          schema.projectImportReference.projectId,
                          source.projectId
                        ),
                        eq(schema.projectImportReference.ticketId, from)
                      )
                    )
                  for (const row of tracked)
                    yield* db
                      .update(schema.projectImportReference)
                      .set({
                        ...target,
                        target:
                          row.kind === "ticket"
                            ? movedTicketMentionTarget(row.target, mentions)
                            : row.target
                      })
                      .where(eq(schema.projectImportReference.id, row.id))
                  const references = yield* db
                    .delete(schema.attachmentReference)
                    .where(
                      and(
                        eq(
                          schema.attachmentReference.projectId,
                          source.projectId
                        ),
                        eq(schema.attachmentReference.holderKind, "ticket"),
                        eq(schema.attachmentReference.holderId, from)
                      )
                    )
                    .returning({
                      attachmentId: schema.attachmentReference.attachmentId
                    })
                  if (references.length > 0)
                    yield* db
                      .insert(schema.attachmentReference)
                      .values(
                        references.map(({ attachmentId }) => ({
                          attachmentId,
                          projectId: destination.projectId,
                          holderKind: "ticket" as const,
                          holderId: to
                        }))
                      )
                      .onConflictDoNothing()
                  yield* db
                    .update(schema.commentIndex)
                    .set(target)
                    .where(
                      and(
                        eq(schema.commentIndex.projectId, source.projectId),
                        eq(schema.commentIndex.ticketId, from)
                      )
                    )
                  yield* db
                    .update(schema.ticketActivity)
                    .set(target)
                    .where(
                      and(
                        eq(schema.ticketActivity.projectId, source.projectId),
                        eq(schema.ticketActivity.ticketId, from)
                      )
                    )
                  const remappedHistory = [...historyHashes].some(
                    ([oldHash, newHash]) => oldHash !== newHash
                  )
                  if (remappedHistory) {
                    const edits = yield* db
                      .select({
                        id: schema.ticketActivity.id,
                        change: schema.ticketActivity.change
                      })
                      .from(schema.ticketActivity)
                      .where(
                        and(
                          eq(
                            schema.ticketActivity.projectId,
                            destination.projectId
                          ),
                          eq(schema.ticketActivity.ticketId, to),
                          eq(
                            sql<string>`${schema.ticketActivity.change}->>'kind'`,
                            "description_edited"
                          )
                        )
                      )
                    for (const row of edits) {
                      if (row.change.kind !== "description_edited") continue
                      const nextFrom =
                        row.change.fromHash === undefined
                          ? undefined
                          : (historyHashes.get(row.change.fromHash) ??
                            row.change.fromHash)
                      const nextTo =
                        row.change.toHash === undefined
                          ? undefined
                          : (historyHashes.get(row.change.toHash) ??
                            row.change.toHash)
                      if (
                        nextFrom === row.change.fromHash &&
                        nextTo === row.change.toHash
                      )
                        continue
                      const nextChange: {
                        kind: "description_edited"
                        fromHash?: string
                        toHash?: string
                      } = { kind: "description_edited" }
                      if (nextFrom !== undefined) nextChange.fromHash = nextFrom
                      if (nextTo !== undefined) nextChange.toHash = nextTo
                      yield* db
                        .update(schema.ticketActivity)
                        .set({ change: nextChange })
                        .where(eq(schema.ticketActivity.id, row.id))
                    }
                  }
                  yield* db
                    .update(schema.ticketSubscription)
                    .set(target)
                    .where(
                      and(
                        eq(
                          schema.ticketSubscription.projectId,
                          source.projectId
                        ),
                        eq(schema.ticketSubscription.ticketId, from),
                        inArray(
                          schema.ticketSubscription.userId,
                          db
                            .select({ userId: schema.projectMember.userId })
                            .from(schema.projectMember)
                            .where(
                              eq(
                                schema.projectMember.projectId,
                                destination.projectId
                              )
                            )
                        )
                      )
                    )
                  yield* db
                    .delete(schema.ticketSubscription)
                    .where(
                      and(
                        eq(
                          schema.ticketSubscription.projectId,
                          source.projectId
                        ),
                        eq(schema.ticketSubscription.ticketId, from)
                      )
                    )
                  yield* db
                    .update(schema.inboxEntry)
                    .set(target)
                    .where(
                      and(
                        eq(schema.inboxEntry.projectId, source.projectId),
                        eq(schema.inboxEntry.ticketId, from),
                        inArray(
                          schema.inboxEntry.userId,
                          db
                            .select({ userId: schema.projectMember.userId })
                            .from(schema.projectMember)
                            .where(
                              eq(
                                schema.projectMember.projectId,
                                destination.projectId
                              )
                            )
                        )
                      )
                    )
                  yield* db
                    .delete(schema.inboxEntry)
                    .where(
                      and(
                        eq(schema.inboxEntry.projectId, source.projectId),
                        eq(schema.inboxEntry.ticketId, from)
                      )
                    )
                }),
              { discard: true }
            )
          ),
          Effect.andThen(
            db
              .update(schema.attachmentIndex)
              .set({ projectId: destination.projectId })
              .where(
                and(
                  eq(schema.attachmentIndex.projectId, source.projectId),
                  inArray(
                    schema.attachmentIndex.id,
                    db
                      .select({ id: schema.attachmentReference.attachmentId })
                      .from(schema.attachmentReference)
                      .where(
                        and(
                          eq(
                            schema.attachmentReference.projectId,
                            destination.projectId
                          ),
                          eq(schema.attachmentReference.holderKind, "ticket"),
                          inArray(
                            schema.attachmentReference.holderId,
                            moved.map(({ to }) => to)
                          )
                        )
                      )
                  ),
                  notExists(
                    db
                      .select({ id: schema.attachmentReference.attachmentId })
                      .from(schema.attachmentReference)
                      .where(
                        and(
                          eq(
                            schema.attachmentReference.attachmentId,
                            schema.attachmentIndex.id
                          ),
                          eq(
                            schema.attachmentReference.projectId,
                            source.projectId
                          )
                        )
                      )
                  )
                )
              )
          )
        )
      )
      .pipe(Effect.orDie)

  const repointMentionsOfMovedTickets = (
    source: TicketProject,
    context: MoveMentionContext
  ) =>
    Effect.gen(function* () {
      const ids = yield* ticketDocs.listIds(source.orgSlug, source.slug)
      const needles = [...context.moved.keys()].flatMap((id) => [
        `](${formatMentionHref("ticket", id)})`,
        `](${formatMentionHref("comment", id)}/`,
        `](${formatMentionHref("comment", `${source.slug}/${id}`)}/`
      ])
      yield* Effect.forEach(
        ids,
        (id) =>
          Effect.gen(function* () {
            const raw = yield* ticketDocs.readRaw(
              source.orgSlug,
              source.slug,
              id
            )
            if (!needles.some((needle) => raw.content.includes(needle))) return
            yield* withTicketDocumentLock(
              source.orgSlug,
              source.slug,
              id,
              ticketDocs.update(
                source.orgSlug,
                source.slug,
                id,
                (existing) => {
                  const body = rewriteMentionsOfMovedTickets(
                    existing.body,
                    context,
                    source.slug
                  )
                  const commentsRegion = rewriteMentionsOfMovedTickets(
                    existing.commentsRegion,
                    context,
                    source.slug
                  )
                  return Effect.succeed(
                    body === existing.body &&
                      commentsRegion === existing.commentsRegion
                      ? existing
                      : { ...existing, body, commentsRegion }
                  )
                },
                undefined,
                { silent: true }
              )
            )
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logError("move: repointing a mention failed", {
                orgSlug: source.orgSlug,
                slug: source.slug,
                ticketId: id,
                cause
              })
            )
          ),
        { concurrency: 8, discard: true }
      )
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logError("move: repointing mentions failed", cause)
      )
    )

  const move = Effect.fn("TicketCommands.move")(function* (
    id: string,
    input: MoveTicketInput
  ) {
    const source = yield* ProjectScope
    const { orgSlug, userId } = source
    if (input.toProject === source.slug) {
      return yield* new TicketMoveRejected({ kind: "same_project" })
    }
    const destination = yield* access.project(orgSlug, input.toProject)
    if (!destination.permissions.can({ ticket: ["create"] })) {
      return yield* new Forbidden()
    }
    const { projectKey, sameRepository, plan } = yield* moveDestinationOf(
      source,
      destination
    )
    if (plan.statuses.length === 0) {
      return yield* new TicketMoveRejected({ kind: "destination_no_statuses" })
    }
    if (input.status !== undefined && !plan.statuses.includes(input.status)) {
      return yield* new UnknownStatus({ status: input.status })
    }

    const rootId = makeTicketId(id)
    const root = yield* readTicket(source, id)
    const children = yield* childIds(source, userId, id)
    if (isEpic(root) && children.length > 0) {
      return yield* new TicketMoveRejected({ kind: "epic_has_tickets" })
    }
    const sourceIds = [rootId, ...children.map((child) => makeTicketId(child))]

    const result = yield* withRanksLock(
      destination,
      withTicketLocks(
        source,
        sourceIds,
        Effect.gen(function* () {
          const originals = yield* Effect.forEach(sourceIds, (sourceId) =>
            ticketDocs.read(orgSlug, source.slug, sourceId)
          )
          const childrenNow = yield* childIds(source, userId, id)
          if (
            childrenNow.length !== children.length ||
            childrenNow.some((child) => !children.includes(child))
          ) {
            return yield* new TicketChanged({ kind: "move_ticket_changed" })
          }
          if (isEpic(originals[0]) && children.length > 0) {
            return yield* new TicketMoveRejected({ kind: "epic_has_tickets" })
          }
          const fieldsOf = originals.map((original) =>
            planTicketMove(
              original,
              plan,
              original.id === rootId ? input.status : undefined
            )
          )
          const moved: Array<MovedTicket> = []
          for (const [index, original] of originals.entries()) {
            const { dropped } = fieldsOf[index]
            moved.push({
              from: original.id,
              to: yield* reserveFreeTicketId(destination, projectKey),
              dropped
            })
          }
          const mentions: MoveMentionContext = {
            fromProject: source.slug,
            toProject: destination.slug,
            moved: new Map(moved.map(({ from, to }) => [from, to]))
          }
          const newIdOf = (sourceId: TicketId | undefined) =>
            sourceId === undefined ? undefined : mentions.moved.get(sourceId)
          const movedAlong = (ids: ReadonlyArray<TicketId> | undefined) =>
            (ids ?? []).flatMap((sourceId) => {
              const next = mentions.moved.get(sourceId)
              return next === undefined ? [] : [makeTicketId(next)]
            })
          const now = yield* DateTime.nowAsDate
          const topRanks = ranksBetween(
            { lower: null, upper: yield* ticketIndex.topRank(destination) },
            originals.length
          )
          const byRank = originals.toSorted(compareByRank)
          const documents = originals.map((original, index) => {
            const fields = fieldsOf[index]
            const linked = sameRepository ? original : withoutGitLink(original)
            return {
              ...linked,
              id: moved[index].to,
              type: fields.type,
              status: makeTicketStatus(fields.status ?? plan.statuses[0]),
              rank: topRanks[byRank.indexOf(original)],
              tags: fields.tags,
              assignees: [...fields.assignees],
              estimate: fields.keepsEstimate ? original.estimate : undefined,
              sprint: undefined,
              parent:
                original.id === rootId
                  ? undefined
                  : makeOptionalTicketId(newIdOf(original.parent)),
              splitFrom: makeOptionalTicketId(newIdOf(original.splitFrom)),
              blockedBy: movedAlong(original.blockedBy),
              relatedTo: movedAlong(original.relatedTo),
              duplicateOf: makeOptionalTicketId(newIdOf(original.duplicateOf)),
              movedFrom: [
                ...(original.movedFrom ?? []),
                formatMovedFrom(source.slug, original.id)
              ],
              updatedBy: userId,
              updatedAt: now,
              body: rewriteMentionsInMovedTicket(original.body, mentions),
              commentsRegion: rewriteMentionsInMovedTicket(
                original.commentsRegion,
                mentions
              )
            } satisfies TicketDocs.TicketDocument
          })

          const historyHashes = yield* ticketActivity.copyDescriptionHistory(
            source,
            destination,
            sourceIds,
            (body) => rewriteMentionsInMovedTicket(body, mentions)
          )

          const created: Array<TicketDocs.TicketDocument> = []
          yield* Effect.forEach(
            documents,
            (document) =>
              ticketDocs
                .create(
                  orgSlug,
                  destination.slug,
                  document,
                  (persisted) =>
                    Effect.sync(() => created.push(persisted)).pipe(
                      Effect.andThen(
                        Effect.all(
                          [
                            attachments.reconcile(
                              orgSlug,
                              destination.slug,
                              { kind: "ticket", id: persisted.id },
                              ticketFileBody(
                                persisted.body,
                                persisted.commentsRegion
                              )
                            ),
                            figmaLinks.reconcileTicket(
                              orgSlug,
                              destination.slug,
                              persisted.id,
                              persisted.title,
                              persisted.body
                            )
                          ],
                          { concurrency: 2, discard: true }
                        )
                      ),
                      Effect.andThen(
                        ticketIndex.upsertTicket(destination, persisted)
                      )
                    ),
                  { autoSubscribe: false }
                )
                .pipe(
                  Effect.catchTag("TicketIdTaken", () =>
                    Effect.fail(new TicketChanged({ kind: "move_id_taken" }))
                  )
                ),
            { discard: true }
          ).pipe(
            Effect.onError(() =>
              Effect.forEach(
                created,
                (document) => discardSplitResult(destination, document),
                { discard: true }
              )
            )
          )

          yield* Effect.forEach(
            sourceIds,
            (sourceId) => groups.removeTicketFromAllGroups(source, sourceId),
            { discard: true }
          ).pipe(
            Effect.andThen(
              rehomeTicketRows(
                source,
                destination,
                moved,
                mentions,
                historyHashes
              )
            ),
            Effect.onError(() =>
              Effect.forEach(
                created,
                (document) => discardSplitResult(destination, document),
                { discard: true }
              )
            )
          )

          yield* Effect.gen(function* () {
            yield* Effect.forEach(
              documents,
              (document, index) =>
                ticketActivity.record(
                  orgSlug,
                  destination.slug,
                  {
                    kind: "ticket",
                    id: document.id,
                    content: TicketDocs.ticketFileContent(document)
                  },
                  [
                    {
                      ticketId: document.id,
                      change: {
                        kind: "moved" as const,
                        fromProject: source.slug,
                        fromId: moved[index].from
                      }
                    }
                  ],
                  null,
                  Effect.void
                ),
              { discard: true }
            )
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logError("move: recording the move failed", {
                orgSlug,
                from: source.slug,
                to: destination.slug,
                moved,
                cause
              })
            )
          )
          yield* Effect.forEach(
            originals,
            (original) =>
              discardSplitResult(source, original, { writeLockHeld: true }),
            { discard: true }
          )

          return { moved, mentions }
        }).pipe(
          (effect) =>
            groups.withSprints(() =>
              withTicketWriteLocks(orgSlug, source.slug, sourceIds, effect)
            ),
          Effect.uninterruptible
        )
      )
    )

    yield* repointMentionsOfMovedTickets(source, result.mentions)

    return {
      projectSlug: makeSlug(destination.slug),
      id: result.moved[0].to,
      moved: result.moved
    } satisfies MoveTicketResult
  })

  const removeOne = (project: TicketProject, id: string) =>
    Effect.gen(function* () {
      const { orgSlug, slug } = project
      yield* groups.withSprints(() =>
        groups.removeTicketFromAllGroups(project, id)
      )
      yield* withTicketDocumentLock(
        orgSlug,
        slug,
        id,
        withTicketWriteLocks(
          orgSlug,
          slug,
          [id],
          ticketActivity
            .removeTicket(orgSlug, slug, id)
            .pipe(
              Effect.andThen(
                removeTicketFile(project, id, { writeLockHeld: true })
              ),
              Effect.uninterruptible
            )
        )
      )
    })

  const remove: TicketCommands["Service"]["remove"] = Effect.fn(
    "TicketCommands.remove"
  )(function* (id, options) {
    const scope = yield* ProjectScope
    const { orgSlug, slug, userId } = scope
    yield* ticketDocs.readRaw(orgSlug, slug, id)
    const subtree = new Set([id])
    if (options?.cascadeSubTickets === true) {
      for (const parentId of subtree)
        for (const childId of yield* childIds(scope, userId, parentId))
          subtree.add(childId)
    } else {
      const children = yield* childIds(scope, userId, id)
      yield* releaseChildren(scope, userId, id, children)
    }
    yield* Effect.forEach(
      [...subtree].toReversed(),
      (each) =>
        removeOne(scope, each).pipe(
          Effect.catchTag("NotFound", () => Effect.void)
        ),
      { discard: true }
    )
  })

  const releaseChildren = (
    project: TicketProject,
    userId: string,
    parentId: string,
    children: ReadonlyArray<string>
  ) =>
    Effect.gen(function* () {
      const now = yield* DateTime.nowAsDate
      yield* Effect.forEach(
        children,
        (childId) =>
          withTicketDocumentLock(
            project.orgSlug,
            project.slug,
            childId,
            ticketDocs.update(
              project.orgSlug,
              project.slug,
              childId,
              (existing) =>
                Effect.succeed({
                  ...existing,
                  parent: undefined,
                  updatedBy: userId,
                  updatedAt: now
                }),
              (next) => ticketIndex.upsertTicket(project, next)
            )
          ).pipe(
            Effect.catchCause((cause) =>
              Effect.logError("remove: releasing child ticket failed", {
                orgSlug: project.orgSlug,
                slug: project.slug,
                parentId,
                childId,
                cause
              })
            )
          ),
        { concurrency: 4, discard: true }
      )
    })

  const withTicketLocks = <A, E, R>(
    project: TicketProject,
    ids: ReadonlyArray<string>,
    effect: Effect.Effect<A, E, R>
  ) =>
    ids
      .toSorted()
      .reduceRight(
        (inner, id) =>
          withTicketDocumentLock(project.orgSlug, project.slug, id, inner),
        effect
      )

  const bulkUpdate = Effect.fn("TicketCommands.bulkUpdate")(function* (
    input: BulkUpdateTicketsInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug, userId, projectId } = scope
    const ids = [...new Set(input.tickets)]
    const { sprint, position, ...fields } = input.patch
    const touchesTickets =
      Object.keys(fields).length > 0 || position !== undefined
    const [, , , view] = yield* Effect.all(
      [
        fields.status === undefined
          ? Effect.void
          : validateStatusExists(projectId, fields.status),
        fields.tags === undefined
          ? Effect.void
          : validateTagsExist(projectId, listEditAdds(fields.tags)),
        validateEstimate(scope, fields.estimate),
        gitView
      ],
      { concurrency: "unbounded" }
    )

    const written: Array<
      Readonly<{
        original: TicketDocs.TicketDocument
        next: TicketDocs.TicketDocument
      }>
    > = []
    const restored = new Set<string>()
    const revertWritten = Effect.suspend(() =>
      Effect.forEach(
        written,
        ({ original, next }) =>
          Effect.gen(function* () {
            const current = yield* ticketDocs.read(orgSlug, slug, next.id)
            const reverted = revertTicketPatch(original, next, current)
            if (reverted !== null) {
              yield* ticketDocs.write(orgSlug, slug, next.id, reverted)
              restored.add(next.id)
              yield* ticketIndex.upsertTicket(scope, reverted)
            }
          }).pipe(Effect.ignore),
        { concurrency: BULK_WRITE_CONCURRENCY, discard: true }
      )
    )
    const write = (sprints: SprintFiles | null) =>
      Effect.gen(function* () {
        const originals = yield* Effect.forEach(
          ids,
          (id) => ticketDocs.read(orgSlug, slug, id),
          { concurrency: 8 }
        )
        const now = yield* DateTime.nowAsDate
        const finished = yield* finishedStatuses.forProject(orgSlug, slug)
        const retyped =
          fields.type === undefined ||
          originals.every((existing) => existing.type === fields.type)
            ? null
            : yield* bodyAfterTypeChange(scope, fields.type)
        const ranks =
          position === undefined
            ? null
            : yield* ranksAt(scope, originals, position)
        const sprintOf = (existing: TicketDocs.TicketDocument) =>
          sprint === undefined || sprints === null
            ? existing.sprint
            : (sprint ?? undefined)
        const patched = originals.map((existing) => {
          const next = {
            ...applyTicketPatch(existing, fields, userId, now),
            sprint: sprintOf(existing)
          }
          const rank = ranks?.get(existing.id)
          const ranked = rank === undefined ? next : { ...next, rank }
          return retyped === null || next.type === existing.type
            ? ranked
            : { ...ranked, body: retyped(existing.body) }
        })
        const changes = originals.map((existing, index) =>
          fieldChangesOf(existing, patched[index])
        )
        if (touchesTickets) {
          const change = batchChangeOf(changes)
          yield* requireTicketChange(
            ranks === null ? change : { ...change, content: true }
          )
        }
        if (
          sprints !== null &&
          originals.some(
            (existing, index) =>
              existing.sprint !== undefined &&
              existing.sprint !== patched[index].sprint
          )
        ) {
          yield* requirePolicy((scope) =>
            GroupPolicy.can(scope, "sprint", "remove_ticket")
          )
        }
        const startsAgents = yield* Effect.forEach(
          originals,
          (existing, index) =>
            validateAssigneeChange(
              userId,
              existing.assignees,
              patched[index].assignees
            ),
          { concurrency: 8 }
        )
        const lookups = hierarchyLookups(scope, userId)
        for (const [index, existing] of originals.entries()) {
          yield* validateHierarchy(
            lookups,
            hierarchyChangeOf(existing, patched[index])
          )
          if (
            sprints !== null &&
            breaksEpicSprintRule(existing, patched[index], sprints)
          ) {
            return yield* new HierarchyInvalid({ kind: "epic_in_sprint" })
          }
        }
        const nexts = originals.map((existing, index) => {
          const next = patched[index]
          if (
            touchesTickets &&
            (ranks !== null || !isUnchanged(changes[index]))
          ) {
            return clearFlagWhenFinished(existing, next, finished)
          }
          return next.sprint === existing.sprint
            ? existing
            : { ...existing, sprint: next.sprint }
        })

        yield* Effect.forEach(
          nexts.map((next, index) => [next, index] as const),
          ([next, index]) =>
            Effect.gen(function* () {
              const original = originals[index]
              if (next === original) return
              const saved = yield* ticketDocs.update(
                orgSlug,
                slug,
                next.id,
                (current) => {
                  const rebased = rebaseTicketPatch(original, next, current)
                  return Effect.succeed(
                    sprint === undefined
                      ? rebased
                      : { ...rebased, sprint: next.sprint }
                  )
                },
                (saved) =>
                  Effect.gen(function* () {
                    nexts[index] = saved
                    written.push({
                      original:
                        sprint === undefined
                          ? { ...original, sprint: saved.sprint }
                          : original,
                      next: saved
                    })
                    yield* ticketIndex.upsertTicket(scope, saved)
                  }),
                { settleLater: true }
              )
              if (saved.body !== original.body) {
                yield* reconcileBodyLinks(scope, original, saved)
              }
            }),
          { concurrency: BULK_WRITE_CONCURRENCY, discard: true }
        ).pipe(Effect.onError(() => revertWritten))
        return { originals, nexts, startsAgents }
      })
    const writeAll = withTicketLocks(
      scope,
      ids,
      sprint === undefined && fields.type === undefined
        ? write(null)
        : groups.withSprints((sprints) =>
            Effect.gen(function* () {
              if (sprint !== undefined && sprint !== null) {
                yield* groups.ensureSprintAssignable([sprint])
              }
              return yield* write(sprints)
            })
          )
    ).pipe(
      Effect.onExit((exit) =>
        Effect.forEach(
          ids,
          (id) =>
            ticketActivity.release(
              orgSlug,
              slug,
              { kind: "ticket", id },
              Exit.isFailure(exit) && restored.has(id) ? "discard" : "commit"
            ),
          { concurrency: BULK_WRITE_CONCURRENCY, discard: true }
        )
      )
    )
    const { originals, nexts, startsAgents } = yield* position === undefined
      ? writeAll
      : withRanksLock(scope, writeAll)
    yield* Effect.forEach(
      originals,
      (original, index) =>
        startsAgents[index] && nexts[index] !== original
          ? startAssignedAgents(original.id)
          : Effect.void,
      { discard: true }
    )

    const evicted = new Map<GroupId, Array<TicketId>>()
    for (const [index, original] of originals.entries()) {
      const previous = original.sprint
      if (previous === undefined || previous === nexts[index].sprint) continue
      evicted.set(previous, [...(evicted.get(previous) ?? []), original.id])
    }
    const [entries, target] = yield* Effect.all(
      [
        ticketIndex.list(
          scope,
          nexts.map((next) => next.id)
        ),
        sprint === undefined || sprint === null
          ? Effect.succeed(null)
          : groups.get(sprint)
      ],
      { concurrency: 2 }
    )
    const byId = new Map(entries.map((entry) => [entry.id, entry]))
    return {
      tickets: nexts.flatMap((next) => {
        const entry = byId.get(next.id)
        return entry ? [indexEntryToTicket(entry, view)] : []
      }),
      sprint:
        target === null
          ? null
          : {
              target,
              evicted: [...evicted].map(([groupId, ticketIds]) => ({
                groupId,
                ticketIds
              }))
            }
    }
  })

  const archive = Effect.fn("TicketCommands.archive")(function* (
    id: string,
    input: ArchiveTicketInput = {}
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug } = scope
    const original = input.duplicateOf
    const locked = withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const current = yield* readTicket(scope, id)
        if (current.archivedAt !== null) {
          return yield* new TicketArchiveConflict({ kind: "already_archived" })
        }
        if (original !== undefined) {
          yield* validateRelationTargets(scope, current.id, [original])
          const failure = validateDuplicate(
            yield* ticketIndex.relationEdges(scope),
            current.id,
            original
          )
          if (failure !== null) return yield* failure
        }
        const trimmed = input.reason?.trim()
        const reason =
          trimmed ||
          (original === undefined ? undefined : `duplicate of ${original}`)
        const next = yield* ticketDocs.update(
          orgSlug,
          slug,
          id,
          (existing) =>
            DateTime.nowAsDate.pipe(
              Effect.map((now) => ({
                ...existing,
                duplicateOf: original ?? existing.duplicateOf,
                archivedAt: existing.archivedAt ?? now,
                updatedAt: now
              }))
            ),
          (next) => ticketIndex.upsertTicket(scope, next),
          reason ? { archiveReason: reason } : {}
        )
        return yield* detailOf(next, yield* gitView)
      })
    )
    return yield* original === undefined
      ? locked
      : withRelationsLock(scope, locked)
  })

  const bulkArchive = Effect.fn("TicketCommands.bulkArchive")(function* (
    input: BulkArchiveTicketsInput
  ) {
    const archived = yield* Effect.forEach([...new Set(input.tickets)], (id) =>
      archive(id, { reason: input.reason }).pipe(
        Effect.as([id]),
        Effect.catchTag("TicketArchiveConflict", (error) =>
          error.kind === "already_archived"
            ? Effect.succeed([])
            : Effect.fail(error)
        )
      )
    )
    return { tickets: archived.flat() }
  })

  const bulkDelete = Effect.fn("TicketCommands.bulkDelete")(function* (
    input: BulkDeleteTicketsInput
  ) {
    const ids = [...new Set(input.tickets)]
    yield* Effect.forEach(
      ids,
      (id) =>
        remove(id, { cascadeSubTickets: input.cascadeSubTickets }).pipe(
          Effect.catchTag("NotFound", () => Effect.void)
        ),
      { discard: true }
    )
    return { tickets: ids }
  })

  const unarchive = Effect.fn("TicketCommands.unarchive")(function* (
    id: string
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const current = yield* readTicket(scope, id)
        if (current.archivedAt === null) {
          return yield* new TicketArchiveConflict({ kind: "not_archived" })
        }
        const next = yield* ticketDocs.update(
          orgSlug,
          slug,
          id,
          (existing) =>
            DateTime.nowAsDate.pipe(
              Effect.map((updatedAt) => {
                const { duplicateOf: _duplicateOf, ...rest } = existing
                return { ...rest, archivedAt: null, updatedAt }
              })
            ),
          (next) => ticketIndex.upsertTicket(scope, next)
        )
        return yield* detailOf(next, yield* gitView)
      })
    )
  })

  const withoutDeletedTargets = (
    project: TicketProject,
    document: TicketDocs.TicketDocument
  ) =>
    Effect.gen(function* () {
      const targets = [
        ...(document.blockedBy ?? []),
        ...(document.relatedTo ?? [])
      ]
      if (targets.length === 0) return document
      const indexed = yield* ticketIndex.existingIds(project, targets)
      const deleted = new Set<string>()
      for (const target of targets.filter((id) => !indexed.has(id))) {
        const gone = yield* ticketDocs
          .read(project.orgSlug, project.slug, target)
          .pipe(
            Effect.as(false),
            Effect.catchTag("NotFound", () => Effect.succeed(true)),
            Effect.orElseSucceed(() => false)
          )
        if (gone) deleted.add(target)
      }
      if (deleted.size === 0) return document
      const keep = (list: ReadonlyArray<TicketId> | undefined) => {
        const rest = (list ?? []).filter((id) => !deleted.has(id))
        return rest.length === 0 ? undefined : rest
      }
      return {
        ...document,
        blockedBy: keep(document.blockedBy),
        relatedTo: keep(document.relatedTo)
      }
    })

  const editRelations = (
    project: TicketProject,
    write: RelationWrite,
    apply: typeof withRelation | typeof withoutRelation
  ) =>
    withTicketDocumentLock(
      project.orgSlug,
      project.slug,
      write.owner,
      ticketDocs.update(
        project.orgSlug,
        project.slug,
        write.owner,
        (existing) =>
          Effect.gen(function* () {
            const edited = yield* withoutDeletedTargets(project, {
              ...existing,
              [write.field]: apply(existing[write.field], write.id)
            })
            const unchanged =
              (edited.blockedBy ?? []).join() ===
                (existing.blockedBy ?? []).join() &&
              (edited.relatedTo ?? []).join() ===
                (existing.relatedTo ?? []).join()
            if (unchanged) return existing
            yield* requireTicketChange({
              content: true,
              status: false,
              assignees: false
            })
            return { ...edited, updatedAt: yield* DateTime.nowAsDate }
          }),
        (next) => ticketIndex.upsertTicket(project, next)
      )
    )

  const mark = Effect.fn("TicketCommands.mark")(function* (
    id: string,
    input: MarkTicketInput
  ) {
    const scope = yield* ProjectScope
    const ticket = makeTicketId(id)
    yield* withRelationsLock(
      scope,
      Effect.gen(function* () {
        yield* readTicket(scope, id)
        yield* validateRelationTargets(scope, ticket, [input.target])
        const edges = yield* ticketIndex.relationEdges(scope)
        const failure = validateMark(edges, ticket, input)
        if (failure !== null) return yield* failure
        if (
          input.kind === "related" &&
          isRelated(edges, ticket, input.target)
        ) {
          return yield* Effect.void
        }
        return yield* editRelations(
          scope,
          markWrite(ticket, input),
          withRelation
        )
      })
    )
    return yield* detailOf(yield* readTicket(scope, id), yield* gitView)
  })

  const unmark = Effect.fn("TicketCommands.unmark")(function* (
    id: string,
    input: MarkTicketInput
  ) {
    const scope = yield* ProjectScope
    const ticket = makeTicketId(id)
    yield* withRelationsLock(
      scope,
      Effect.forEach(
        unmarkWrites(ticket, input),
        (write) => {
          const edit = editRelations(scope, write, withoutRelation)
          return write.owner === ticket
            ? edit
            : edit.pipe(Effect.catchTag("NotFound", () => Effect.void))
        },
        { discard: true }
      )
    )
    return yield* detailOf(yield* readTicket(scope, id), yield* gitView)
  })

  return TicketCommands.of({
    mark,
    unmark,
    bulkUpdate,
    quickCreate,
    create,
    update,
    clearStaleEstimates,
    split,
    move,
    remove,
    archive,
    bulkArchive,
    bulkDelete,
    unarchive
  })
})

export const layer = Layer.effect(TicketCommands, make)
