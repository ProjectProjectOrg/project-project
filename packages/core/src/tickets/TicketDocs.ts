import {
  ActivityActor,
  activityActorUserId,
  extractAttachmentRefs,
  extractFigmaRefs,
  DueChange,
  DueDate,
  Estimate,
  estimateToken,
  parseEstimateToken,
  type ActivityCause,
  type TicketActivityChange,
  GroupId,
  PullRequestState,
  TagName,
  TicketId,
  TicketPriority,
  TicketRank,
  TicketBranchEntry,
  TicketFlag,
  TicketStatus,
  StoredTicketType,
  type NotFound
} from "@pp/shared"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Struct from "effect/Struct"

import {
  relationChanges,
  sprintChanges,
  ticketChanges,
  type SprintRef
} from "../activity/changes"
import { ticketCreatedEvents, ticketEvents } from "../activity/projectEvents"
import * as TicketActivity from "../activity/TicketActivity"
import * as Attachments from "../attachments/Attachments"
import * as FigmaLinks from "../figma/FigmaLinks"
import { inboxNotices } from "../inbox/events"
import * as KeyedLock from "../locks/KeyedLock"
import { markdownFileContent, ticketFileBody } from "../markdown/fileContent"
import * as Markdown from "../markdown/Markdown"
import { FinishedStatuses } from "../projects/FinishedStatuses"
import { commentChanges, subscriptionIntents } from "../subscriptions/intents"
import * as TicketIndexWriter from "./TicketIndexWriter"
import { clearFlagWhenFinished } from "./ticketPatch"
import type { TicketProject } from "./ticketProject"

const TicketFrontmatterOnDisk = Schema.Struct({
  id: TicketId,
  title: Schema.String,
  status: TicketStatus,
  type: StoredTicketType,
  priority: TicketPriority.pipe(
    Schema.withDecodingDefaultTypeKey(Effect.succeed("med" as const))
  ),
  rank: TicketRank,
  estimate: Schema.optionalKey(Schema.Union([Schema.Finite, Schema.String])),
  due: Schema.optionalKey(
    Schema.NullOr(Schema.Union([Schema.Date, Schema.String]))
  ),
  dueHistory: Schema.optionalKey(Schema.Array(DueChange)),
  tags: Schema.Array(TagName).pipe(
    Schema.withDecodingDefaultTypeKey(Effect.succeed([]))
  ),
  branches: Schema.optionalKey(
    Schema.Array(TicketBranchEntry).check(
      Schema.makeFilter(
        (entries) =>
          new Set(entries.map((entry) => entry.branch)).size === entries.length,
        { expected: "unique branch names" }
      )
    )
  ),
  repo: Schema.optionalKey(Schema.String),
  ignoredBranches: Schema.optionalKey(Schema.Array(Schema.String)),
  branchAutoLinkDisabled: Schema.optionalKey(Schema.Boolean),
  branch: Schema.optionalKey(Schema.NullOr(Schema.String)),
  pr: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  prState: Schema.optionalKey(Schema.NullOr(PullRequestState)),
  prDraft: Schema.optionalKey(Schema.Boolean),
  lastTransitionedPr: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  assignees: Schema.optionalKey(Schema.Array(Schema.String)),
  assignee: Schema.optionalKey(Schema.NullOr(Schema.String)),
  parent: Schema.optionalKey(TicketId),
  sprint: Schema.optionalKey(GroupId),
  archivedAt: Schema.NullOr(Schema.DateFromString).pipe(
    Schema.withDecodingDefaultTypeKey(Effect.succeed(null))
  ),
  flag: Schema.optionalKey(TicketFlag),
  splitFrom: Schema.optionalKey(TicketId),
  movedFrom: Schema.optionalKey(Schema.Array(Schema.String)),
  blockedBy: Schema.optionalKey(Schema.Array(TicketId)),
  relatedTo: Schema.optionalKey(Schema.Array(TicketId)),
  duplicateOf: Schema.optionalKey(TicketId),
  createdBy: Schema.String,
  createdAt: Schema.DateFromString,
  updatedBy: Schema.optionalKey(Schema.String),
  updatedAt: Schema.DateFromString
})

const gitKeysOnDisk = [
  "branches",
  "repo",
  "ignoredBranches",
  "branchAutoLinkDisabled",
  "branch",
  "pr",
  "prState",
  "prDraft",
  "lastTransitionedPr"
] as const

const TicketGitValue = {
  repo: Schema.optional(Schema.String),
  branch: Schema.NullOr(Schema.String),
  branchAutoLinkDisabled: Schema.optional(Schema.Boolean),
  pr: Schema.NullOr(Schema.Finite),
  prState: Schema.NullOr(PullRequestState),
  prDraft: Schema.optional(Schema.Boolean),
  prBase: Schema.optional(Schema.String),
  lastTransitionedPr: Schema.NullOr(Schema.Finite),
  stack: Schema.optional(Schema.Array(TicketBranchEntry)),
  ignoredBranches: Schema.optional(Schema.Array(Schema.String))
}

const TicketFrontmatterValue = Schema.Struct({
  ...Struct.evolve(
    Struct.omit(TicketFrontmatterOnDisk.fields, ["assignee", ...gitKeysOnDisk]),
    {
      estimate: () => Schema.optional(Estimate),
      due: () => Schema.optional(DueDate),
      dueHistory: () => Schema.optional(Schema.Array(DueChange)),
      assignees: () => Schema.Array(Schema.String),
      parent: () => Schema.optional(TicketId),
      sprint: () => Schema.optional(GroupId),
      splitFrom: () => Schema.optional(TicketId),
      blockedBy: () => Schema.optional(Schema.Array(TicketId)),
      relatedTo: () => Schema.optional(Schema.Array(TicketId)),
      duplicateOf: () => Schema.optional(TicketId),
      updatedBy: () => Schema.String
    }
  ),
  ...TicketGitValue
})

const gitKeysInMemory = [
  "repo",
  "branch",
  "branchAutoLinkDisabled",
  "pr",
  "prState",
  "prDraft",
  "prBase",
  "lastTransitionedPr",
  "stack",
  "ignoredBranches"
] as const satisfies ReadonlyArray<keyof typeof TicketGitValue>

type TicketGitOnDisk = Readonly<
  Pick<typeof TicketFrontmatterOnDisk.Type, (typeof gitKeysOnDisk)[number]>
>
type TicketGit = Readonly<Schema.Struct.Type<typeof TicketGitValue>>

const branchEntryOnDisk = (entry: TicketBranchEntry) =>
  Object.assign(
    { branch: entry.branch },
    entry.base === undefined ? {} : { base: entry.base },
    entry.pr === undefined ? {} : { pr: entry.pr },
    entry.prState === undefined ? {} : { prState: entry.prState },
    entry.prDraft ? { prDraft: true as const } : {},
    entry.landed ? { landed: true as const } : {}
  )

const gitFromDisk = (input: TicketGitOnDisk) => {
  const [own, ...stack] = input.branches ?? []
  const flags = Object.assign(
    {},
    input.branchAutoLinkDisabled ? { branchAutoLinkDisabled: true } : {},
    input.ignoredBranches && input.ignoredBranches.length > 0
      ? { ignoredBranches: input.ignoredBranches }
      : {}
  )
  if (own === undefined) {
    return Object.assign(
      flags,
      input.repo === undefined || !input.branch ? {} : { repo: input.repo },
      {
        branch: input.branch ?? null,
        pr: input.pr ?? null,
        prState: input.prState ?? null,
        lastTransitionedPr: input.lastTransitionedPr ?? null
      },
      input.prDraft ? { prDraft: true } : {}
    )
  }
  return Object.assign(
    flags,
    input.repo === undefined ? {} : { repo: input.repo },
    {
      branch: own.branch,
      pr: own.pr ?? null,
      prState: own.prState ?? null,
      lastTransitionedPr: own.landed ? (own.pr ?? null) : null
    },
    own.prDraft ? { prDraft: true } : {},
    own.base === undefined ? {} : { prBase: own.base },
    stack.length > 0 ? { stack } : {}
  )
}

const gitToDisk = (input: TicketGit) => {
  const own: ReadonlyArray<TicketBranchEntry> =
    input.branch === null
      ? []
      : [
          Object.assign(
            { branch: input.branch },
            input.prBase === undefined ? {} : { base: input.prBase },
            input.pr === null ? {} : { pr: input.pr },
            input.prState === null ? {} : { prState: input.prState },
            { prDraft: input.prDraft ?? false },
            {
              landed: input.pr !== null && input.lastTransitionedPr === input.pr
            }
          )
        ]
  const stack = input.branch === null ? [] : (input.stack ?? [])
  const branches = [...own, ...stack].map(branchEntryOnDisk)
  return Object.assign(
    {},
    branches.length > 0 ? { branches } : {},
    branches.length > 0 && input.repo !== undefined ? { repo: input.repo } : {},
    input.ignoredBranches && input.ignoredBranches.length > 0
      ? { ignoredBranches: input.ignoredBranches }
      : {},
    input.branchAutoLinkDisabled
      ? { branchAutoLinkDisabled: true as const }
      : {}
  )
}

type DecodedEstimate = Readonly<{ estimate?: Estimate }>

const decodedEstimate = (token: number | string | undefined) => {
  const estimate = token === undefined ? null : parseEstimateToken(token)
  return (estimate === null ? {} : { estimate }) satisfies DecodedEstimate
}

const decodeDue = Schema.decodeUnknownOption(DueDate)

const decodedDue = (value: typeof TicketFrontmatterOnDisk.Type.due) =>
  Option.match(
    decodeDue(
      value instanceof Date
        ? DateTime.formatIsoDateUtc(DateTime.fromDateUnsafe(value))
        : value
    ),
    {
      onNone: () => ({}),
      onSome: (due) => ({ due })
    }
  )

export const TicketFrontmatter = TicketFrontmatterOnDisk.pipe(
  Schema.decodeTo(
    Schema.toType(TicketFrontmatterValue),
    SchemaTransformation.transform({
      decode: (input) =>
        Object.assign(
          Struct.omit(input, [
            "assignee",
            "assignees",
            "updatedBy",
            "parent",
            "sprint",
            "splitFrom",
            "blockedBy",
            "relatedTo",
            "duplicateOf",
            "estimate",
            "due",
            ...gitKeysOnDisk
          ]),
          {
            assignees:
              input.assignees ??
              (input.assignee === undefined || input.assignee === null
                ? []
                : [input.assignee]),
            updatedBy: input.updatedBy ?? input.createdBy,
            ...(input.parent ? { parent: input.parent } : null),
            ...(input.sprint ? { sprint: input.sprint } : null),
            ...(input.splitFrom ? { splitFrom: input.splitFrom } : null),
            ...(input.blockedBy?.length
              ? { blockedBy: input.blockedBy }
              : null),
            ...(input.relatedTo?.length
              ? { relatedTo: input.relatedTo }
              : null),
            ...(input.duplicateOf ? { duplicateOf: input.duplicateOf } : null)
          },
          gitFromDisk(input),
          decodedEstimate(input.estimate),
          decodedDue(input.due)
        ),
      encode: (input) =>
        Object.assign(
          Struct.omit(input, [
            "parent",
            "sprint",
            "splitFrom",
            "blockedBy",
            "relatedTo",
            "duplicateOf",
            "estimate",
            "due",
            "dueHistory",
            ...gitKeysInMemory
          ]),
          gitToDisk(input),
          input.parent ? { parent: input.parent } : {},
          input.sprint ? { sprint: input.sprint } : {},
          input.splitFrom ? { splitFrom: input.splitFrom } : {},
          input.blockedBy?.length ? { blockedBy: input.blockedBy } : {},
          input.relatedTo?.length ? { relatedTo: input.relatedTo } : {},
          input.duplicateOf ? { duplicateOf: input.duplicateOf } : {},
          input.estimate ? { estimate: estimateToken(input.estimate) } : {},
          input.due ? { due: input.due } : {},
          input.dueHistory?.length ? { dueHistory: input.dueHistory } : {}
        )
    })
  )
)
export type TicketFrontmatter = typeof TicketFrontmatter.Type

export class MalformedTicketDocument extends Data.TaggedError(
  "MalformedTicketDocument"
)<{
  readonly orgSlug: string
  readonly slug: string
  readonly ticketId: string
  readonly path: string
  readonly reason: string
  readonly cause: unknown
}> {}

export interface TicketDocument extends TicketFrontmatter {
  readonly body: string
  readonly commentsRegion: string
}

const encodeTicketFrontmatter = Schema.encodeSync(TicketFrontmatter)

export const ticketFileContent = (document: TicketDocument) =>
  markdownFileContent(
    encodeTicketFrontmatter(document),
    ticketFileBody(document.body, document.commentsRegion)
  )

export type TicketActivityOptions = Readonly<{
  cause?: ActivityCause
  statusCause?: ActivityCause
  extra?: ReadonlyArray<TicketActivityChange>
  silent?: boolean
  archiveReason?: string
  settleLater?: boolean
}>

export type TicketUpdateOptions<E = never, R = never> = TicketActivityOptions &
  Readonly<{
    onSaved?: (document: TicketDocument) => Effect.Effect<void, E, R>
  }>

export type TicketCreateOptions = Readonly<{
  autoSubscribe?: boolean
  onSaved?: (document: TicketDocument) => void
}>

export type TicketDiscardOptions = Readonly<{ writeLockHeld?: boolean }>

export class TicketDocs extends Context.Service<
  TicketDocs,
  Readonly<{
    listIds: (
      orgSlug: string,
      slug: string
    ) => Effect.Effect<ReadonlyArray<TicketId>, Markdown.MarkdownError>
    read: (
      orgSlug: string,
      slug: string,
      id: string
    ) => Effect.Effect<
      TicketDocument,
      NotFound | Markdown.MarkdownError | MalformedTicketDocument
    >
    create: (
      project: TicketProject,
      document: TicketDocument,
      options?: TicketCreateOptions
    ) => Effect.Effect<void, Markdown.MarkdownError | Markdown.TicketIdTaken>
    restore: (
      project: TicketProject,
      document: TicketDocument
    ) => Effect.Effect<void, Markdown.MarkdownError>
    update: <E, R>(
      project: TicketProject,
      id: string,
      transform: (
        document: TicketDocument
      ) => Effect.Effect<TicketDocument, E, R>,
      options?: TicketUpdateOptions<E, R>
    ) => Effect.Effect<
      TicketDocument,
      NotFound | Markdown.MarkdownError | MalformedTicketDocument | E,
      R | ActivityActor
    >
    remove: (
      project: TicketProject,
      id: string
    ) => Effect.Effect<void, NotFound | Markdown.MarkdownError>
    discard: (
      project: TicketProject,
      id: string,
      options?: TicketDiscardOptions
    ) => Effect.Effect<void>
    scanRaw: <Id extends string, A>(
      orgSlug: string,
      slug: string,
      ids: ReadonlyArray<Id>,
      select: (id: Id, content: string) => A | null
    ) => Effect.Effect<ReadonlyArray<A>, Markdown.MarkdownError>
    readRaw: (
      orgSlug: string,
      slug: string,
      id: string
    ) => Effect.Effect<
      { path: string; content: string },
      NotFound | Markdown.MarkdownError
    >
  }>
>()("@pp/core/tickets/TicketDocs") {}

const decodeFrontmatter = Schema.decodeUnknownEffect(TicketFrontmatter)
const decodeSprintName = Schema.decodeUnknownOption(
  Schema.Struct({ name: Schema.String })
)
const encodeFrontmatter = Schema.encodeSync(TicketFrontmatter)
const isTicketId = Schema.is(TicketId)

function toDocument(
  frontmatter: TicketFrontmatter,
  body: string,
  commentsRegion: string
) {
  return {
    ...frontmatter,
    body,
    commentsRegion
  }
}

const annotateTicketDoc = <A, E, R>(
  operation: string,
  orgSlug: string,
  slug: string,
  attributes: Readonly<Record<string, string | number>>,
  effect: Effect.Effect<A, E, R>
) => {
  const annotations = {
    module: "TicketDocs",
    operation,
    orgSlug,
    slug,
    ...attributes
  }
  return Effect.annotateCurrentSpan(annotations).pipe(
    Effect.andThen(effect),
    Effect.annotateLogs(annotations)
  )
}

const linkedText = (document: TicketDocument) =>
  ticketFileBody(document.body, document.commentsRegion)

const hasAttachmentRefs = (document: TicketDocument) =>
  extractAttachmentRefs(linkedText(document)).length > 0

const hasFigmaRefs = (document: TicketDocument) =>
  extractFigmaRefs(document.body).length > 0

const make = Effect.gen(function* () {
  const markdown = yield* Markdown.Markdown
  const keyedLock = yield* KeyedLock.KeyedLock
  const ticketActivity = yield* TicketActivity.TicketActivity
  const finishedStatuses = yield* FinishedStatuses
  const attachments = yield* Attachments.Attachments
  const figmaLinks = yield* FigmaLinks.FigmaLinks
  const indexWriter = yield* TicketIndexWriter.TicketIndexWriter

  const syncAttachments = (project: TicketProject, document: TicketDocument) =>
    ticketActivity.descriptionSnapshotTexts(project, document.id).pipe(
      Effect.flatMap((snapshots) =>
        attachments.reconcile(
          project.orgSlug,
          project.slug,
          { kind: "ticket", id: document.id },
          [linkedText(document), ...snapshots].join("\n\n")
        )
      ),
      Effect.catchCause((cause) =>
        Effect.logError("ticket attachment sync failed", cause)
      )
    )

  const syncFigmaLinks = (project: TicketProject, document: TicketDocument) =>
    figmaLinks.reconcileTicket(
      project.orgSlug,
      project.slug,
      document.id,
      document.title,
      document.body
    )

  const publish = (
    project: TicketProject,
    previous: TicketDocument | null,
    document: TicketDocument
  ) => {
    const either = (has: (document: TicketDocument) => boolean) =>
      has(document) || (previous !== null && has(previous))
    const bodyChanged = previous?.body !== document.body
    const textChanged =
      bodyChanged || previous.commentsRegion !== document.commentsRegion
    return Effect.all(
      [
        textChanged && either(hasAttachmentRefs)
          ? syncAttachments(project, document)
          : Effect.void,
        bodyChanged && either(hasFigmaRefs)
          ? syncFigmaLinks(project, document)
          : Effect.void
      ],
      { concurrency: 2, discard: true }
    ).pipe(Effect.andThen(indexWriter.upsertTicket(project, document)))
  }

  const removeFile = (project: TicketProject, id: string) =>
    markdown
      .removeTicketFile(project.orgSlug, project.slug, id)
      .pipe(
        Effect.andThen(
          Effect.all(
            [
              attachments.reconcile(
                project.orgSlug,
                project.slug,
                { kind: "ticket", id },
                ""
              ),
              figmaLinks.reconcileTicket(
                project.orgSlug,
                project.slug,
                id,
                "",
                ""
              )
            ],
            { concurrency: 2, discard: true }
          )
        ),
        Effect.andThen(indexWriter.deleteTicket(project, id))
      )

  const withMutationLock = <A, E, R>(
    orgSlug: string,
    slug: string,
    id: string,
    effect: Effect.Effect<A, E, R>
  ) =>
    keyedLock.withLock(KeyedLock.LockKey.ticketWrite(orgSlug, slug, id), effect)

  const sprintRef = (orgSlug: string, slug: string, id: GroupId | undefined) =>
    id === undefined
      ? Effect.succeed(null)
      : markdown.readGroupFile(orgSlug, slug, id).pipe(
          Effect.map(
            (file) =>
              ({
                id,
                name: decodeSprintName(file.data).pipe(
                  Option.match({
                    onNone: () => id,
                    onSome: ({ name }) => name
                  })
                )
              }) satisfies SprintRef
          ),
          Effect.orElseSucceed(() => ({ id, name: id }) satisfies SprintRef)
        )

  const listIds = Effect.fn("TicketDocs.listIds")(function* (
    orgSlug: string,
    slug: string
  ) {
    return yield* annotateTicketDoc(
      "listIds",
      orgSlug,
      slug,
      {},
      markdown
        .listTicketIds(orgSlug, slug)
        .pipe(Effect.map((ids) => ids.filter(isTicketId)))
    )
  })

  const read = Effect.fn("TicketDocs.read")(function* (
    orgSlug: string,
    slug: string,
    id: string
  ) {
    return yield* annotateTicketDoc(
      "read",
      orgSlug,
      slug,
      { ticketId: id },
      Effect.gen(function* () {
        const file = yield* markdown.readTicketParts(orgSlug, slug, id)
        const frontmatter = yield* decodeFrontmatter(file.data).pipe(
          Effect.mapError(
            (cause) =>
              new MalformedTicketDocument({
                orgSlug,
                slug,
                ticketId: id,
                path: `orgs/${orgSlug}/projects/${slug}/tickets/${id}.md`,
                cause,
                reason: "invalid_frontmatter"
              })
          )
        )
        return toDocument(frontmatter, file.description, file.region)
      })
    )
  })

  const create = Effect.fn("TicketDocs.create")(function* (
    project: TicketProject,
    document: TicketDocument,
    options: TicketCreateOptions = {}
  ) {
    const { orgSlug, slug } = project
    return yield* annotateTicketDoc(
      "create",
      orgSlug,
      slug,
      { ticketId: document.id },
      withMutationLock(
        orgSlug,
        slug,
        document.id,
        ticketActivity
          .record(
            orgSlug,
            slug,
            {
              kind: "ticket",
              id: document.id,
              content: ticketFileContent(document)
            },
            relationChanges(null, document),
            null,
            markdown.createTicketFile(
              orgSlug,
              slug,
              document.id,
              encodeFrontmatter(document),
              ticketFileBody(document.body, document.commentsRegion)
            ),
            ticketCreatedEvents(document),
            options.autoSubscribe === false
              ? {}
              : {
                  subscriptions: subscriptionIntents(null, document),
                  notices: inboxNotices(null, document)
                }
          )
          .pipe(
            Effect.provideService(
              ActivityActor,
              ActivityActor.user(document.createdBy)
            )
          )
          .pipe(
            Effect.andThen(Effect.sync(() => options.onSaved?.(document))),
            Effect.andThen(publish(project, null, document)),
            Effect.uninterruptible
          )
      )
    )
  })

  const writeContent = Effect.fn("TicketDocs.write")(function* (
    orgSlug: string,
    slug: string,
    id: string,
    content: string
  ) {
    return yield* annotateTicketDoc(
      "write",
      orgSlug,
      slug,
      { ticketId: id },
      markdown.writeTicketFileRaw(orgSlug, slug, id, content)
    )
  })

  const restore = (project: TicketProject, document: TicketDocument) =>
    writeContent(
      project.orgSlug,
      project.slug,
      document.id,
      ticketFileContent(document)
    ).pipe(
      Effect.andThen(
        Effect.all(
          [
            syncAttachments(project, document),
            syncFigmaLinks(project, document)
          ],
          { concurrency: 2, discard: true }
        )
      ),
      Effect.andThen(indexWriter.upsertTicket(project, document))
    )

  const update = Effect.fn("TicketDocs.update")(function* <E, R>(
    project: TicketProject,
    id: string,
    transform: (
      document: TicketDocument
    ) => Effect.Effect<TicketDocument, E, R>,
    { onSaved, ...activity }: TicketUpdateOptions<E, R> = {}
  ) {
    const { orgSlug, slug } = project
    return yield* annotateTicketDoc(
      "update",
      orgSlug,
      slug,
      { ticketId: id },
      withMutationLock(
        orgSlug,
        slug,
        id,
        Effect.gen(function* () {
          const current = yield* read(orgSlug, slug, id)
          const transformed = yield* transform(current)
          if (transformed === current) {
            if (onSaved) yield* onSaved(current)
            return current
          }
          const actor = yield* ActivityActor
          const touched =
            transformed.updatedAt.getTime() !== current.updatedAt.getTime()
          const finished =
            current.status === transformed.status
              ? null
              : yield* finishedStatuses.forProject(orgSlug, slug)
          const stamped = touched
            ? {
                ...transformed,
                updatedBy: activityActorUserId(actor) ?? transformed.updatedBy
              }
            : transformed
          const next =
            finished === null
              ? stamped
              : clearFlagWhenFinished(current, stamped, finished)
          const sprints =
            activity.silent || current.sprint === next.sprint
              ? []
              : sprintChanges(
                  yield* sprintRef(orgSlug, slug, current.sprint),
                  yield* sprintRef(orgSlug, slug, next.sprint)
                )
          const changes = activity.silent
            ? []
            : [
                ...ticketChanges(current, next, activity.archiveReason),
                ...sprints,
                ...(activity.extra ?? [])
              ]
          const events =
            activity.silent || finished === null
              ? []
              : ticketEvents(current, next, finished)
          const content = ticketFileContent(next)
          const comments = commentChanges(
            current.commentsRegion,
            next.commentsRegion
          )
          if (changes.some((change) => change.kind === "description_edited"))
            yield* Effect.all(
              [
                markdown.saveDescriptionSnapshot(orgSlug, slug, current.body),
                markdown.saveDescriptionSnapshot(orgSlug, slug, next.body)
              ],
              { concurrency: 2, discard: true }
            )
          return yield* Effect.gen(function* () {
            yield* ticketActivity.record(
              orgSlug,
              slug,
              { kind: "ticket", id, content },
              [
                ...changes.map((change) =>
                  change.kind === "status_changed" &&
                  activity.statusCause !== undefined
                    ? { ticketId: next.id, change, cause: activity.statusCause }
                    : { ticketId: next.id, change }
                ),
                ...(activity.silent ? [] : relationChanges(current, next))
              ],
              activity.cause ?? null,
              writeContent(orgSlug, slug, id, content),
              events,
              {
                subscriptions: subscriptionIntents(current, next, comments),
                notices: activity.silent
                  ? []
                  : inboxNotices(current, next, comments),
                finished:
                  finished ??
                  (current.archivedAt === null && next.archivedAt !== null
                    ? yield* finishedStatuses.forProject(orgSlug, slug)
                    : null),
                statusBefore: current.status,
                settleLater: activity.settleLater,
                touched:
                  !activity.silent &&
                  current.commentsRegion !== next.commentsRegion,
                commentsChanged: current.commentsRegion !== next.commentsRegion
              }
            )
            if (changes.some((change) => change.kind === "description_edited"))
              yield* ticketActivity
                .pruneDescriptionHistory(orgSlug, slug, next.id)
                .pipe(Effect.ignore)
            if (onSaved) yield* onSaved(next)
            yield* publish(project, current, next)
            return next
          }).pipe(Effect.uninterruptible)
        })
      )
    )
  })

  const remove = Effect.fn("TicketDocs.remove")(function* (
    project: TicketProject,
    id: string
  ) {
    const { orgSlug, slug } = project
    return yield* annotateTicketDoc(
      "remove",
      orgSlug,
      slug,
      { ticketId: id },
      withMutationLock(
        orgSlug,
        slug,
        id,
        ticketActivity
          .removeTicket(orgSlug, slug, id)
          .pipe(Effect.andThen(removeFile(project, id)), Effect.uninterruptible)
      )
    )
  })

  const discard = Effect.fn("TicketDocs.discard")(function* (
    project: TicketProject,
    id: string,
    options: TicketDiscardOptions = {}
  ) {
    const { orgSlug, slug } = project
    const removal = removeFile(project, id).pipe(
      Effect.andThen(ticketActivity.removeTicket(orgSlug, slug, id)),
      Effect.ignore
    )
    return yield* annotateTicketDoc(
      "discard",
      orgSlug,
      slug,
      { ticketId: id },
      options.writeLockHeld
        ? removal
        : withMutationLock(orgSlug, slug, id, removal)
    )
  })

  const scanRaw = Effect.fn("TicketDocs.scanRaw")(function* <
    Id extends string,
    A
  >(
    orgSlug: string,
    slug: string,
    ids: ReadonlyArray<Id>,
    select: (id: Id, content: string) => A | null
  ) {
    return yield* annotateTicketDoc(
      "scanRaw",
      orgSlug,
      slug,
      { tickets: ids.length },
      markdown.scanTicketFiles(orgSlug, slug, ids, select)
    )
  })

  const readRaw = Effect.fn("TicketDocs.readRaw")(function* (
    orgSlug: string,
    slug: string,
    id: string
  ) {
    return yield* annotateTicketDoc(
      "readRaw",
      orgSlug,
      slug,
      { ticketId: id },
      markdown.readTicketFileRaw(orgSlug, slug, id)
    )
  })

  return TicketDocs.of({
    listIds,
    read,
    create,
    restore,
    update,
    remove,
    discard,
    readRaw,
    scanRaw
  })
})

export const layer = Layer.effect(TicketDocs, make)
