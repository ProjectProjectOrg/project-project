import * as Access from "@pp/server-core/access/Access"
import { writableSpace } from "@pp/server-core/access/docAccess"
import * as TicketActivityFeed from "@pp/server-core/activity/TicketActivityFeed"
import * as TicketDescriptionHistory from "@pp/server-core/activity/TicketDescriptionHistory"
import * as AttachmentUploads from "@pp/server-core/attachments/AttachmentUploads"
import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import * as Comments from "@pp/server-core/comments/Comments"
import * as Docs from "@pp/server-core/docs/Docs"
import * as DocRooms from "@pp/server-core/docs/rooms/DocRooms"
import * as ProjectGitAutomation from "@pp/server-core/git/ProjectGitAutomation"
import * as TicketBranches from "@pp/server-core/git/TicketBranches"
import * as TicketGitSync from "@pp/server-core/git/TicketGitSync"
import * as GroupDocs from "@pp/server-core/groups/GroupDocs"
import * as Groups from "@pp/server-core/groups/Groups"
import * as Inbox from "@pp/server-core/inbox/Inbox"
import * as Library from "@pp/server-core/library/Library"
import * as ProjectDocs from "@pp/server-core/projects/ProjectDocs"
import * as ProjectMembers from "@pp/server-core/projects/ProjectMembers"
import * as Projects from "@pp/server-core/projects/Projects"
import * as ProjectStatuses from "@pp/server-core/projects/ProjectStatuses"
import * as OrgStorage from "@pp/server-core/storage/OrgStorage"
import * as TicketSubscriptions from "@pp/server-core/subscriptions/TicketSubscriptions"
import * as Tags from "@pp/server-core/tags/Tags"
import * as TicketCommands from "@pp/server-core/tickets/TicketCommands"
import * as TicketDocs from "@pp/server-core/tickets/TicketDocs"
import * as TicketIndex from "@pp/server-core/tickets/TicketIndex"
import * as TicketIndexMaintenance from "@pp/server-core/tickets/TicketIndexMaintenance"
import * as TicketMoves from "@pp/server-core/tickets/TicketMoves"
import * as TicketQueries from "@pp/server-core/tickets/TicketQueries"
import {
  ActivityActor,
  blockLookupFor,
  expandTypeKeepingHints,
  applyTicketBodyEdits,
  formatAttachmentMarkdown,
  BodyEditFailed,
  InvalidBlocks,
  SprintInvalid,
  GIT_AUTOMATION_EVENTS,
  InboxEntryId,
  isDocContent,
  isRasterImageContentType,
  NotFound,
  parseTicketBlocks,
  permits,
  ProjectScope,
  serializeTicketBlocks,
  stripDefinitionHints,
  Tools,
  CurrentUser,
  TicketListQuery,
  Validation,
  validateTicketBlocks,
  tryDecodeCursor,
  encodeCursor,
  type AttachBranchInput,
  type CompleteSprintInput,
  type CreateCommentInput,
  type CreateGroupInput,
  type CreateTicketInput,
  type DocSpaceRef,
  type GroupFilter,
  type GitAutomation,
  type GroupId,
  type Pagination,
  type ProjectStatus,
  type SprintState,
  type TicketBodyEdit,
  type TicketId,
  type UpdateGroupInput,
  type UpdateTicketInput,
  TicketBlockSegment
} from "@pp/shared"
import type { Tool } from "effect/ai"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Match from "effect/Match"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"

import { createTicket } from "../tickets/createTicket"
import { toolRunner } from "./runTool"

const DEFAULT_LIMIT = 50

const sanitizeMcpBody = (body: string) =>
  Effect.gen(function* () {
    const [firstIssue] = validateTicketBlocks(body)
    if (firstIssue !== undefined) {
      return yield* new InvalidBlocks(firstIssue)
    }
    const segments = parseTicketBlocks(body)
    if (!segments.some(TicketBlockSegment.$is("block"))) return body
    const library = yield* Library.Library
    const lookup = blockLookupFor(yield* library.projectLibrary())
    return serializeTicketBlocks(
      segments.map((segment) => {
        if (TicketBlockSegment.$is("markdown")(segment)) return segment
        const definition = lookup(segment.type)
        return definition === undefined
          ? segment
          : {
              ...segment,
              content: stripDefinitionHints(segment.content, definition.content)
            }
      })
    )
  })

const withBlocks = <T extends Readonly<{ body: string }>>(detail: T) => ({
  ...detail,
  blocks: parseTicketBlocks(detail.body).flatMap((segment) =>
    TicketBlockSegment.$is("block")(segment)
      ? [
          {
            type: segment.type,
            sync: segment.sync === true,
            content: segment.content
          }
        ]
      : []
  )
})

const me = (_input: {}) =>
  Effect.gen(function* () {
    const current = yield* CurrentUser
    const betterAuth = yield* BetterAuth.BetterAuth
    const [user, orgs] = yield* Effect.all(
      [betterAuth.me(current, null), betterAuth.listOrganizations(current.id)],
      { concurrency: 2 }
    )
    return {
      user,
      roles: orgs.map((o) => ({ orgSlug: o.orgSlug, role: o.role }))
    }
  })

const list_orgs = (input: Pagination) =>
  Effect.gen(function* () {
    const current = yield* CurrentUser
    const betterAuth = yield* BetterAuth.BetterAuth
    return yield* betterAuth.listOrganizationsPaged(
      current.id,
      tryDecodeCursor(input.cursor),
      input.limit ?? DEFAULT_LIMIT
    )
  })

const get_org = Effect.fn("get_org")(function* (input: { orgSlug: string }) {
  const current = yield* CurrentUser
  const betterAuth = yield* BetterAuth.BetterAuth
  const org = yield* betterAuth.getOrganization(current.id, input.orgSlug)
  const orgStorage = yield* OrgStorage.OrgStorage
  const { status, lastCheckedAt } = yield* orgStorage.getStatus()
  return { ...org, storage: { status, lastCheckedAt } }
})

const list_projects = (input: { orgSlug: string } & Pagination) =>
  Effect.flatMap(Projects.Projects, (projects) =>
    projects.listPaged(
      tryDecodeCursor(input.cursor),
      input.limit ?? DEFAULT_LIMIT
    )
  )

const get_project = (_input: { orgSlug: string; projectSlug: string }) =>
  Effect.flatMap(Projects.Projects, (projects) => projects.get())

const list_groups = (
  input: {
    orgSlug: string
    projectSlug: string
    filter?: GroupFilter
  } & Pagination
) =>
  Effect.flatMap(Groups.Groups, (groups) =>
    groups.listPaged(
      input.filter,
      tryDecodeCursor(input.cursor),
      input.limit ?? DEFAULT_LIMIT
    )
  )

const list_sprints = (
  input: {
    orgSlug: string
    projectSlug: string
    state?: SprintState
  } & Pagination
) =>
  Effect.flatMap(Groups.Groups, (groups) =>
    groups.listSprintsPaged(
      input.state,
      tryDecodeCursor(input.cursor),
      input.limit ?? DEFAULT_LIMIT
    )
  )

const get_group = (input: {
  orgSlug: string
  projectSlug: string
  id: string
}) => Effect.flatMap(Groups.Groups, (groups) => groups.get(input.id))

const list_tickets = (
  input: {
    orgSlug: string
    projectSlug: string
  } & TicketListQuery &
    Pick<Pagination, "limit">
) =>
  Effect.gen(function* () {
    const queries = yield* TicketQueries.TicketQueries
    const page = yield* queries.list(TicketListQuery.make(input), input.limit)
    return {
      items: page.items.map((row) => row.ticket),
      nextCursor: page.nextCursor
    }
  })

const search_tickets = (
  input: typeof Tools.tools.search_tickets.parametersSchema.Type
) =>
  Effect.gen(function* () {
    const queries = yield* TicketQueries.TicketQueries
    return { items: yield* queries.textSearch(input) }
  })

const list_comments = (
  input: typeof Tools.tools.list_comments.parametersSchema.Type
) => Effect.flatMap(Comments.Comments, (comments) => comments.list(input.id))

const list_ticket_activity = (
  input: typeof Tools.tools.list_ticket_activity.parametersSchema.Type
) =>
  Effect.flatMap(TicketActivityFeed.TicketActivityFeed, (feed) =>
    feed.list(input.id, input.cursor)
  )

const list_ticket_description_history = (
  input: typeof Tools.tools.list_ticket_description_history.parametersSchema.Type
) =>
  Effect.flatMap(TicketDescriptionHistory.TicketDescriptionHistory, (history) =>
    history.list(input.id)
  )

const get_ticket_description_revision = (
  input: typeof Tools.tools.get_ticket_description_revision.parametersSchema.Type
) =>
  Effect.flatMap(TicketDescriptionHistory.TicketDescriptionHistory, (history) =>
    history.getRevision(input.id, input.revisionId)
  )

const get_ticket = (input: {
  orgSlug: string
  projectSlug: string
  id: string
}) =>
  Effect.gen(function* () {
    const queries = yield* TicketQueries.TicketQueries
    const detail = yield* queries.get(input.id)
    return withBlocks(detail)
  })

const statusesWithAutomation = (
  statuses: ReadonlyArray<ProjectStatus>,
  automation: GitAutomation
) => ({
  statuses: statuses.map((status) => ({
    ...status,
    setBy: GIT_AUTOMATION_EVENTS.filter(
      (event) => automation.rules[event] === status.slug
    )
  })),
  automationForwardOnly: automation.forwardOnly
})

const list_statuses = (_input: { orgSlug: string; projectSlug: string }) =>
  Effect.gen(function* () {
    const statuses = yield* (yield* ProjectStatuses.ProjectStatuses).list()
    const scope = yield* ProjectScope
    if (!permits(scope.permissions, { github: ["read"] })) return { statuses }
    const automation =
      yield* (yield* ProjectGitAutomation.ProjectGitAutomation).get()
    return statusesWithAutomation(statuses, automation)
  })

const list_tags = (
  input: { orgSlug: string; projectSlug: string } & Pagination
) =>
  Effect.flatMap(Tags.Tags, (tags) =>
    tags.listPaged(tryDecodeCursor(input.cursor), input.limit ?? DEFAULT_LIMIT)
  )

const list_members = (
  input: { orgSlug: string; projectSlug: string } & Pagination
) =>
  Effect.flatMap(ProjectMembers.ProjectMembers, (members) =>
    members.listMembersPaged(
      tryDecodeCursor(input.cursor),
      input.limit ?? DEFAULT_LIMIT
    )
  )

type GitStateInput = Readonly<{
  orgSlug: string
  projectSlug: string
  ticketId?: string
}>

const get_git_state = (input: GitStateInput) =>
  Effect.flatMap(TicketGitSync.TicketGitSync, (git) =>
    git.getGitState(input.ticketId, { sync: false })
  )

const sync_git_state = (input: GitStateInput) =>
  Effect.flatMap(TicketGitSync.TicketGitSync, (git) =>
    git.getGitState(input.ticketId, { sync: true })
  )

const get_project_doc = (input: { orgSlug: string; projectSlug: string }) =>
  Effect.gen(function* () {
    const docs = yield* ProjectDocs.ProjectDocs
    return yield* docs.readRaw(input.orgSlug, input.projectSlug)
  })

const get_group_doc = (input: {
  orgSlug: string
  projectSlug: string
  id: string
}) =>
  Effect.gen(function* () {
    const docs = yield* GroupDocs.GroupDocs
    return yield* docs.readRaw(input.orgSlug, input.projectSlug, input.id)
  })

const get_ticket_doc = (input: {
  orgSlug: string
  projectSlug: string
  id: string
}) =>
  Effect.gen(function* () {
    const docs = yield* TicketDocs.TicketDocs
    return yield* docs.readRaw(input.orgSlug, input.projectSlug, input.id)
  })

const docSpaceRef = Effect.fnUntraced(function* ({
  space: kind = "project",
  projectSlug
}: Pick<
  typeof Tools.tools.create_doc.parametersSchema.Type,
  "space" | "projectSlug"
>) {
  if (kind === "project" && projectSlug !== undefined)
    return { kind, projectSlug } satisfies DocSpaceRef
  if (kind !== "project" && projectSlug === undefined)
    return { kind } satisfies DocSpaceRef
  return yield* new Validation({ reason: "doc_space_unclear" })
})

const chosenDocSpaces = Effect.fnUntraced(function* (
  input: typeof Tools.tools.list_docs.parametersSchema.Type
) {
  const access = yield* Access.Access
  if (input.projectSlug !== undefined)
    return [yield* access.docSpace(input.orgSlug, yield* docSpaceRef(input))]
  const all = yield* access.docSpaces()
  return all.filter(
    ({ space }) => input.space === undefined || space.kind === input.space
  )
})

const accessibleDoc = Effect.fnUntraced(function* ({
  orgSlug,
  id,
  projectSlug
}: typeof Tools.tools.get_doc.parametersSchema.Type) {
  const found = yield* (yield* Access.Access).doc(orgSlug, id)
  return projectSlug === undefined ||
    (found.space.kind === "project" && found.space.slug === projectSlug)
    ? found
    : yield* new NotFound()
})

const list_doc_spaces = (_input: { orgSlug: string }) =>
  Effect.gen(function* () {
    const access = yield* Access.Access
    const docs = yield* Docs.Docs
    return yield* docs.spaces(yield* access.docSpaces())
  })

const list_docs = (input: typeof Tools.tools.list_docs.parametersSchema.Type) =>
  Effect.gen(function* () {
    const docs = yield* Docs.Docs
    return yield* docs.list(yield* chosenDocSpaces(input))
  })

const search_docs = (
  input: typeof Tools.tools.search_docs.parametersSchema.Type
) =>
  Effect.gen(function* () {
    const docs = yield* Docs.Docs
    return yield* docs.search(yield* chosenDocSpaces(input), input)
  })

const get_doc = (input: typeof Tools.tools.get_doc.parametersSchema.Type) =>
  Effect.gen(function* () {
    const docs = yield* Docs.Docs
    return yield* docs.get(yield* accessibleDoc(input), input.id)
  })

const create_doc = (
  input: typeof Tools.tools.create_doc.parametersSchema.Type
) =>
  Effect.gen(function* () {
    const access = yield* Access.Access
    const docs = yield* Docs.Docs
    const target = yield* access.docSpace(
      input.orgSlug,
      yield* docSpaceRef(input)
    )
    return yield* docs.create(yield* writableSpace(target), {
      parentId: input.parentId ?? null,
      title: input.title,
      content: input.content ?? ""
    })
  })

const writerName = Match.type<ActivityActor["Service"]>().pipe(
  Match.discriminatorsExhaustive("kind")({
    agent: (actor) => `agent:${actor.userId}:${actor.clientId}`,
    user: (actor) => `user:${actor.userId}`,
    system: (actor) => `system:${actor.source}`
  })
)

const contentChange = (
  input: typeof Tools.tools.update_doc.parametersSchema.Type
) => {
  const { content, edits } = input
  if (edits !== undefined)
    return (saved: Effect.Effect<string>) =>
      Effect.gen(function* () {
        const result = applyTicketBodyEdits(yield* saved, edits)
        if (Result.isFailure(result))
          return yield* new BodyEditFailed(result.failure)
        if (!isDocContent(result.success))
          return yield* new Validation({ reason: "doc_too_large" })
        return result.success
      })
  if (content !== undefined) return () => Effect.succeed(content)
  return undefined
}

const update_doc = (
  input: typeof Tools.tools.update_doc.parametersSchema.Type
) =>
  Effect.gen(function* () {
    if (input.content !== undefined && input.edits !== undefined)
      return yield* new Validation({ reason: "edits_with_content" })
    const docs = yield* Docs.Docs
    const found = yield* accessibleDoc(input)
    const space = yield* writableSpace(found)
    if (input.title !== undefined)
      yield* docs.rename(space, input.id, { title: input.title })
    const change = contentChange(input)
    if (change !== undefined) {
      const rooms = yield* DocRooms.DocRooms
      yield* rooms.edit(
        space,
        input.id,
        change,
        writerName(yield* ActivityActor)
      )
    }
    return yield* docs.get(found, input.id)
  })

const move_doc = (input: typeof Tools.tools.move_doc.parametersSchema.Type) =>
  Effect.gen(function* () {
    const { parentId, targetSpace, targetProjectSlug } = input
    const staysInSpace =
      targetSpace === undefined && targetProjectSlug === undefined
    if (staysInSpace && parentId === undefined)
      return yield* new Validation({ reason: "doc_move_without_target" })
    const access = yield* Access.Access
    const docs = yield* Docs.Docs
    const from = yield* writableSpace(yield* accessibleDoc(input))
    const to = staysInSpace
      ? from
      : yield* docSpaceRef({
          space: targetSpace,
          projectSlug: targetProjectSlug
        }).pipe(
          Effect.flatMap((ref) => access.docSpace(input.orgSlug, ref)),
          Effect.flatMap(writableSpace)
        )
    return yield* docs.move(from, input.id, {
      space: to,
      parentId: parentId ?? null
    })
  })

const list_blocks = (_input: { orgSlug: string; projectSlug: string }) =>
  Effect.gen(function* () {
    const library = yield* Library.Library
    const result = yield* library.projectLibrary()
    return result.blocks
      .filter((block) => !block.hidden)
      .map((block) => ({
        key: block.key,
        name: block.name,
        description: block.description,
        sync: block.sync,
        origin: block.origin,
        content: block.content
      }))
  })

const list_types = (_input: { orgSlug: string; projectSlug: string }) =>
  Effect.gen(function* () {
    const library = yield* Library.Library
    const result = yield* library.projectLibrary()
    const lookup = blockLookupFor(result)
    return result.types
      .filter((type) => !type.hidden)
      .map((type) => ({
        key: type.key,
        name: type.name,
        description: type.description,
        priority: type.priority,
        tags: type.tags,
        body: expandTypeKeepingHints(type, lookup)
      }))
  })

const create_ticket = (
  input: { orgSlug: string; projectSlug: string } & CreateTicketInput
) =>
  Effect.gen(function* () {
    const { orgSlug: _orgSlug, projectSlug: _projectSlug, ...payload } = input
    const created = yield* createTicket(
      payload.body === undefined
        ? payload
        : { ...payload, body: yield* sanitizeMcpBody(payload.body) }
    )
    return withBlocks(created)
  })

const editedBody = (id: TicketId, edits: ReadonlyArray<TicketBodyEdit>) =>
  Effect.gen(function* () {
    const ticket = yield* (yield* TicketQueries.TicketQueries).get(id)
    const result = applyTicketBodyEdits(ticket.body, edits)
    if (Result.isFailure(result)) {
      const { index, failure } = result.failure
      return yield* new BodyEditFailed({ index, failure })
    }
    return {
      body: yield* sanitizeMcpBody(result.success),
      expectedBody: ticket.body
    }
  })

const update_ticket = (
  input: {
    orgSlug: string
    projectSlug: string
    id: TicketId
    edits?: ReadonlyArray<TicketBodyEdit>
    expectedUpdatedAt?: Date
  } & UpdateTicketInput
) =>
  Effect.gen(function* () {
    const commands = yield* TicketCommands.TicketCommands
    const {
      orgSlug: _orgSlug,
      projectSlug: _projectSlug,
      id,
      body,
      edits,
      expectedUpdatedAt,
      ...payload
    } = input
    if (edits !== undefined && body !== undefined) {
      return yield* new Validation({ reason: "edits_with_body" })
    }
    const write = Effect.gen(function* () {
      const pending =
        edits === undefined ? undefined : yield* editedBody(id, edits)
      const nextBody =
        body !== undefined ? yield* sanitizeMcpBody(body) : pending?.body
      return yield* commands.update(
        id,
        nextBody === undefined ? payload : { ...payload, body: nextBody },
        undefined,
        { body: pending?.expectedBody, updatedAt: expectedUpdatedAt }
      )
    })
    const updated = yield* edits === undefined
      ? write
      : write.pipe(
          Effect.retry({
            times: 2,
            while: (error) =>
              Predicate.isTagged(error, "TicketChanged") &&
              error.kind === "body_changed"
          })
        )
    return withBlocks(updated.ticket)
  })

const archive_ticket = (
  input: Tool.Parameters<typeof Tools.tools.archive_ticket>
) =>
  Effect.flatMap(TicketCommands.TicketCommands, (commands) =>
    commands.archive(input.id, {
      reason: input.reason,
      duplicateOf: input.duplicateOf
    })
  ).pipe()

const mark_ticket = (input: Tool.Parameters<typeof Tools.tools.mark_ticket>) =>
  Effect.flatMap(TicketCommands.TicketCommands, (commands) =>
    commands.mark(input.id, { kind: input.kind, target: input.target })
  )

const unmark_ticket = (
  input: Tool.Parameters<typeof Tools.tools.unmark_ticket>
) =>
  Effect.flatMap(TicketCommands.TicketCommands, (commands) =>
    commands.unmark(input.id, { kind: input.kind, target: input.target })
  )

const subscribe_ticket = (
  input: Tool.Parameters<typeof Tools.tools.subscribe_ticket>
) =>
  Effect.flatMap(TicketSubscriptions.TicketSubscriptions, (subscriptions) =>
    subscriptions.setSubscribed(input.id, true)
  )

const unsubscribe_ticket = (
  input: Tool.Parameters<typeof Tools.tools.unsubscribe_ticket>
) =>
  Effect.flatMap(TicketSubscriptions.TicketSubscriptions, (subscriptions) =>
    subscriptions.setSubscribed(input.id, false)
  )

const restore_ticket = (
  input: Tool.Parameters<typeof Tools.tools.restore_ticket>
) =>
  Effect.flatMap(TicketCommands.TicketCommands, (commands) =>
    commands.unarchive(input.id)
  )

const move_ticket = (input: Tool.Parameters<typeof Tools.tools.move_ticket>) =>
  Effect.flatMap(TicketMoves.TicketMoves, (moves) =>
    moves.move(input.id, {
      toProject: input.toProject,
      status: input.status
    })
  )

const prepare_ticket_attachment = (
  input: Tool.Parameters<typeof Tools.tools.prepare_ticket_attachment>
) =>
  Effect.gen(function* () {
    const uploads = yield* AttachmentUploads.AttachmentUploads
    const {
      orgSlug: _orgSlug,
      projectSlug: _projectSlug,
      ticketId,
      density,
      width,
      ...payload
    } = input
    const prepared = yield* uploads.prepare(ticketId, payload)
    return {
      ...prepared,
      markdown: formatAttachmentMarkdown({
        kind: isRasterImageContentType(payload.contentType) ? "image" : "file",
        alt: payload.filename,
        url: prepared.url,
        density,
        width
      })
    }
  })

const create_comment = (
  input: CreateCommentInput & {
    orgSlug: string
    projectSlug: string
    ticketId: TicketId
  }
) =>
  Effect.flatMap(Comments.Comments, (comments) =>
    comments.create(input.ticketId, input)
  ).pipe()

const resolve_comment = (
  input: typeof Tools.tools.resolve_comment.parametersSchema.Type
) =>
  Effect.flatMap(Comments.Comments, (comments) =>
    comments.resolve(input.ticketId, input.commentId, input.resolved)
  )

const attach_branch = (
  input: {
    orgSlug: string
    projectSlug: string
    id: TicketId
  } & AttachBranchInput
) =>
  Effect.gen(function* () {
    const branches = yield* TicketBranches.TicketBranches
    const {
      orgSlug: _orgSlug,
      projectSlug: _projectSlug,
      id,
      ...payload
    } = input
    return yield* branches.attachBranch(id, payload)
  })

type StackBranchToolInput = Readonly<{
  orgSlug: string
  projectSlug: string
  id: TicketId
}> &
  AttachBranchInput

const stack_branch = (input: StackBranchToolInput) =>
  Effect.flatMap(TicketBranches.TicketBranches, (branches) =>
    branches.stackBranch(input.id, { name: input.name })
  )

const unstack_branch = (input: StackBranchToolInput) =>
  Effect.flatMap(TicketBranches.TicketBranches, (branches) =>
    branches.unstackBranch(input.id, { name: input.name })
  )

const create_sprint = (
  input: { orgSlug: string; projectSlug: string } & Omit<
    CreateGroupInput,
    "kind"
  >
) =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const { orgSlug: _orgSlug, projectSlug: _projectSlug, ...rest } = input
    return yield* groups.create({ ...rest, kind: "sprint" })
  })

const requireSprintKind = (id: GroupId) =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const group = yield* groups.get(id)
    if (group.kind !== "sprint") {
      return yield* new SprintInvalid({ kind: "not_a_sprint" })
    }
    return group
  })

const update_sprint = (
  input: {
    orgSlug: string
    projectSlug: string
    id: GroupId
  } & Omit<UpdateGroupInput, "completedAt">
) =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const {
      orgSlug: _orgSlug,
      projectSlug: _projectSlug,
      id,
      ...payload
    } = input
    yield* requireSprintKind(id)
    return yield* groups.update(id, payload)
  })

const complete_sprint = (
  input: {
    orgSlug: string
    projectSlug: string
    id: GroupId
  } & CompleteSprintInput
) =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const {
      orgSlug: _orgSlug,
      projectSlug: _projectSlug,
      id,
      ...payload
    } = input
    yield* requireSprintKind(id)
    return yield* groups.complete(id, payload)
  })

const rebuild_ticket_index = (input: {
  orgSlug: string
  projectSlug: string
}) =>
  Effect.gen(function* () {
    const ticketIndex = yield* TicketIndex.TicketIndex
    const maintenance = yield* TicketIndexMaintenance.TicketIndexMaintenance
    const docs = yield* ProjectDocs.ProjectDocs
    const project = yield* ticketIndex.projectFor(
      input.orgSlug,
      input.projectSlug
    )
    const document = yield* docs.read(project.orgSlug, project.slug)
    const taken = yield* ticketIndex.syncFormerKeys(
      project,
      document.formerKeys ?? []
    )
    if (taken.length > 0) {
      yield* Effect.logWarning(
        "former project keys are held by another project"
      ).pipe(
        Effect.annotateLogs({
          orgSlug: project.orgSlug,
          slug: project.slug,
          keys: taken
        })
      )
    }
    const summary = yield* maintenance.reconcileProject(project, {
      force: true
    })
    return {
      orgSlug: project.orgSlug,
      projectSlug: project.slug,
      rebuilt: summary.rebuilt,
      indexed: summary.indexed,
      skipped: summary.skipped,
      drift: {
        missing: summary.drift.missing,
        orphaned: summary.drift.orphaned,
        stale: summary.drift.stale
      }
    }
  })

const add_tickets_to_group = (input: {
  orgSlug: string
  projectSlug: string
  groupId: GroupId
  ticketIds: ReadonlyArray<TicketId>
}) =>
  Effect.flatMap(Groups.Groups, (groups) =>
    groups.addTickets(input.groupId, input.ticketIds)
  )

const entryStatus = (entry: Inbox.EntryState) => ({
  ...entry,
  id: InboxEntryId.make(entry.id)
})

const list_inbox = Effect.fn("list_inbox")(function* (
  input: typeof Tools.tools.list_inbox.parametersSchema.Type
) {
  const inbox = yield* Inbox.Inbox
  const listedAt = DateTime.toDate(yield* DateTime.now)
  const limit = input.limit ?? DEFAULT_LIMIT
  const after = tryDecodeCursor(input.cursor)
  const entries = yield* inbox.list({
    state: input.state,
    since: input.since,
    before:
      after === undefined
        ? undefined
        : {
            at: DateTime.toDate(DateTime.makeUnsafe(after.sort)),
            id: after.id
          },
    limit
  })
  const last = entries.at(-1)
  const nextCursor =
    entries.length < limit || last === undefined
      ? null
      : encodeCursor({ id: last.id, sort: last.latestAt.toISOString() })
  return {
    unread: yield* inbox.count(),
    listedAt,
    items: entries,
    nextCursor
  }
})

const read_inbox_entry = (
  input: typeof Tools.tools.read_inbox_entry.parametersSchema.Type
) =>
  Effect.flatMap(Inbox.Inbox, (inbox) =>
    inbox.markRead(input.id, input.revision)
  ).pipe(Effect.map(entryStatus))

const unread_inbox_entry = (
  input: typeof Tools.tools.unread_inbox_entry.parametersSchema.Type
) =>
  Effect.flatMap(Inbox.Inbox, (inbox) => inbox.markUnread(input.id)).pipe(
    Effect.map(entryStatus)
  )

const delete_inbox_entry = (
  input: typeof Tools.tools.delete_inbox_entry.parametersSchema.Type
) =>
  Effect.flatMap(Inbox.Inbox, (inbox) =>
    inbox.remove(input.id, input.revision)
  ).pipe(Effect.map(entryStatus))

const read_all_inbox = (
  input: typeof Tools.tools.read_all_inbox.parametersSchema.Type
) =>
  Effect.flatMap(Inbox.Inbox, (inbox) => inbox.markAllRead(input.upTo)).pipe(
    Effect.map((read) => ({ read }))
  )

export const ToolHandlersLive = Tools.toLayer(
  Effect.gen(function* () {
    const run = yield* toolRunner
    return Tools.of({
      me: run.user(me),
      list_orgs: run.user(list_orgs),
      get_org: run.org("membership", get_org),
      list_projects: run.org("membership", list_projects),
      get_project: run.project({ docs: ["read"] }, get_project),
      list_groups: run.project({ ticket: ["read"] }, list_groups),
      list_sprints: run.project({ ticket: ["read"] }, list_sprints),
      get_group: run.project({ ticket: ["read"] }, get_group),
      list_tickets: run.project({ ticket: ["read"] }, list_tickets),
      search_tickets: run.project({ ticket: ["read"] }, search_tickets),
      list_comments: run.project({ ticket: ["read"] }, list_comments),
      list_ticket_activity: run.project(
        { ticket: ["read"] },
        list_ticket_activity
      ),
      list_ticket_description_history: run.project(
        { ticket: ["read"] },
        list_ticket_description_history
      ),
      get_ticket_description_revision: run.project(
        { ticket: ["read"] },
        get_ticket_description_revision
      ),
      get_ticket: run.project({ ticket: ["read"] }, get_ticket),
      list_statuses: run.project({ ticket: ["read"] }, list_statuses),
      list_tags: run.project({ ticket: ["read"] }, list_tags),
      list_members: run.project({ ticket: ["read"] }, list_members),
      get_git_state: run.project({ github: ["read"] }, get_git_state),
      sync_git_state: run.project({ github: ["read"] }, sync_git_state),
      get_project_doc: run.project(
        { docs: ["read"], github: ["read"] },
        get_project_doc
      ),
      get_group_doc: run.project({ ticket: ["read"] }, get_group_doc),
      get_ticket_doc: run.project(
        { ticket: ["read", "read_due_history"], github: ["read"] },
        get_ticket_doc
      ),
      list_doc_spaces: run.org("membership", list_doc_spaces),
      list_docs: run.org("membership", list_docs),
      search_docs: run.org("membership", search_docs),
      get_doc: run.org("membership", get_doc),
      create_doc: run.org("membership", create_doc),
      update_doc: run.org("membership", update_doc),
      move_doc: run.org("membership", move_doc),
      list_blocks: run.project({ ticket: ["read"] }, list_blocks),
      list_types: run.project({ ticket: ["read"] }, list_types),
      create_ticket: run.project({ ticket: ["create"] }, create_ticket),
      update_ticket: run.project("membership", update_ticket),
      archive_ticket: run.project({ ticket: ["update"] }, archive_ticket),
      restore_ticket: run.project({ ticket: ["update"] }, restore_ticket),
      move_ticket: run.project({ ticket: ["delete"] }, move_ticket),
      mark_ticket: run.project({ ticket: ["update"] }, mark_ticket),
      unmark_ticket: run.project({ ticket: ["update"] }, unmark_ticket),
      subscribe_ticket: run.project("membership", subscribe_ticket),
      unsubscribe_ticket: run.project("membership", unsubscribe_ticket),
      prepare_ticket_attachment: run.project(
        { attachment: ["upload"] },
        prepare_ticket_attachment
      ),
      create_comment: run.project({ comment: ["create"] }, create_comment),
      resolve_comment: run.project({ comment: ["create"] }, resolve_comment),
      attach_branch: run.project({ github: ["write"] }, attach_branch),
      stack_branch: run.project({ github: ["write"] }, stack_branch),
      unstack_branch: run.project({ github: ["write"] }, unstack_branch),
      rebuild_ticket_index: run.project(
        { settings: ["manage"] },
        rebuild_ticket_index
      ),
      add_tickets_to_group: run.project("membership", add_tickets_to_group),
      create_sprint: run.project({ sprint: ["manage"] }, create_sprint),
      update_sprint: run.project({ sprint: ["manage"] }, update_sprint),
      complete_sprint: run.project({ sprint: ["manage"] }, complete_sprint),
      list_inbox: run.org("membership", list_inbox),
      read_inbox_entry: run.org("membership", read_inbox_entry),
      unread_inbox_entry: run.org("membership", unread_inbox_entry),
      delete_inbox_entry: run.org("membership", delete_inbox_entry),
      read_all_inbox: run.org("membership", read_all_inbox)
    })
  })
)
