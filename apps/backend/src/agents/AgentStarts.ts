import { Db } from "@pp/db"
import { agentStart, projectIndex } from "@pp/db/schema"
import { T3CodeConnections } from "@pp/integration-t3code/Connections"
import { T3CodeHost } from "@pp/integration-t3code/Host"
import { T3CodeLauncher, type LaunchError } from "@pp/integration-t3code/Launch"
import { T3CodeLaunchSettings } from "@pp/integration-t3code/LaunchSettings"
import {
  TicketActivity,
  type RecordEffects
} from "@pp/server-core/activity/TicketActivity"
import { InboxNotice } from "@pp/server-core/inbox/events"
import * as KeyedLock from "@pp/server-core/locks/KeyedLock"
import { AgentAssignees } from "@pp/server-core/tickets/AgentAssignees"
import * as TicketDocs from "@pp/server-core/tickets/TicketDocs"
import * as TicketQueries from "@pp/server-core/tickets/TicketQueries"
import {
  ActivityActor,
  DEFAULT_T3CODE_PROMPT_TEMPLATE,
  UserId,
  T3CodeError,
  type AgentStartError,
  type TicketActivityChange,
  NotFound,
  ProjectScope,
  renderT3CodePrompt,
  ticketPromptValues,
  type StartAgentInput,
  suggestedBranchName,
  type AgentStart,
  type TicketDetail
} from "@pp/shared"
import { and, desc, eq } from "drizzle-orm"
import * as Context from "effect/Context"
import * as Crypto from "effect/Crypto"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"

type StartRow = typeof agentStart.$inferSelect

const makeUserId = Schema.decodeUnknownSync(UserId)

const toStart = (row: StartRow) =>
  ({
    provider: row.provider,
    threadId: row.threadId,
    link: row.link,
    location: row.location,
    modelSelection: row.modelSelection,
    startedAt: DateTime.fromDateUnsafe(row.startedAt)
  }) satisfies AgentStart

const baseRefOf = (ticket: TicketDetail) =>
  ticket.branch === null ? "origin/HEAD" : `origin/${ticket.branch}`

const byRequest = (userId: string, clientRequestId: string) =>
  and(
    eq(agentStart.userId, userId),
    eq(agentStart.clientRequestId, clientRequestId)
  )

export class AgentStarts extends Context.Service<
  AgentStarts,
  Readonly<{
    list: (
      ticketId: string
    ) => Effect.Effect<ReadonlyArray<AgentStart>, never, ProjectScope>
    start: (
      ticketId: string,
      input: StartAgentInput
    ) => Effect.Effect<
      AgentStart,
      LaunchError | NotFound,
      ProjectScope | ActivityActor
    >
    assignees: (typeof AgentAssignees)["Service"]
  }>
>()("@pp/backend/agents/AgentStarts") {}

const make = Effect.gen(function* () {
  const db = yield* Db
  const host = yield* T3CodeHost
  const queries = yield* TicketQueries.TicketQueries
  const docs = yield* TicketDocs.TicketDocs
  const activity = yield* TicketActivity
  const settings = yield* T3CodeLaunchSettings
  const launcher = yield* T3CodeLauncher
  const keyedLock = yield* KeyedLock.KeyedLock
  const connections = yield* T3CodeConnections
  const crypto = yield* Crypto.Crypto

  const findStart = Effect.fn("AgentStarts.findStart")(function* (
    userId: string,
    clientRequestId: string
  ) {
    const rows = yield* db
      .select()
      .from(agentStart)
      .where(byRequest(userId, clientRequestId))
      .limit(1)
      .pipe(Effect.orDie)
    return Option.fromNullishOr(rows[0])
  })

  const promptFor = Effect.fn("AgentStarts.promptFor")(function* (
    ticket: TicketDetail,
    edited: string | undefined
  ) {
    const scope = yield* ProjectScope
    const [launchSettings, project] = yield* Effect.all(
      [
        settings.get(scope.userId),
        db
          .select({ name: projectIndex.name })
          .from(projectIndex)
          .where(eq(projectIndex.id, scope.projectId))
          .limit(1)
          .pipe(Effect.orDie)
      ],
      { concurrency: 2 }
    )
    const values = ticketPromptValues(ticket, {
      url: new URL(
        `/orgs/${scope.orgSlug}/projects/${scope.slug}/tickets/${ticket.id}`,
        host.publicBaseUrl
      ).toString(),
      projectName: project[0]?.name ?? scope.slug
    })
    return renderT3CodePrompt(
      edited ?? launchSettings.promptTemplate ?? DEFAULT_T3CODE_PROMPT_TEMPLATE,
      values
    )
  })

  const list = Effect.fn("AgentStarts.list")(function* (ticketId: string) {
    const scope = yield* ProjectScope
    const rows = yield* db
      .select()
      .from(agentStart)
      .where(
        and(
          eq(agentStart.userId, scope.userId),
          eq(agentStart.projectId, scope.projectId),
          eq(agentStart.ticketId, ticketId)
        )
      )
      .orderBy(desc(agentStart.startedAt))
      .pipe(Effect.orDie)
    return rows.map(toStart)
  })

  const recordChange = Effect.fn("AgentStarts.recordChange")(function* (
    ticketId: string,
    change: TicketActivityChange,
    effects?: RecordEffects
  ) {
    const scope = yield* ProjectScope
    yield* keyedLock.withLock(
      KeyedLock.LockKey.ticketWrite(scope.orgSlug, scope.slug, ticketId),
      Effect.gen(function* () {
        const current = yield* docs.read(scope.orgSlug, scope.slug, ticketId)
        yield* activity.record(
          scope.orgSlug,
          scope.slug,
          {
            kind: "ticket",
            id: ticketId,
            content: TicketDocs.ticketFileContent(current)
          },
          [{ ticketId: current.id, change }],
          null,
          Effect.void,
          undefined,
          effects
        )
      })
    )
  })

  const recordStart = (ticketId: string, row: StartRow) =>
    recordChange(ticketId, {
      kind: "agent_started",
      provider: row.provider,
      threadId: row.threadId,
      link: row.link,
      location: row.location
    })

  const start = Effect.fn("AgentStarts.start")(
    function* (ticketId: string, input: StartAgentInput) {
      const scope = yield* ProjectScope
      const existing = yield* findStart(scope.userId, input.clientRequestId)
      if (Option.isSome(existing)) {
        const row = existing.value
        if (row.projectId !== scope.projectId || row.ticketId !== ticketId) {
          return yield* new NotFound()
        }
        return toStart(row)
      }

      const ticket = yield* queries.get(ticketId)
      const branch = ticket.branch ?? suggestedBranchName(ticket)
      const message = yield* promptFor(ticket, input.promptTemplate)
      const launched = yield* launcher.launch(scope.userId, {
        projectId: scope.projectId,
        clientRequestId: input.clientRequestId,
        title: `${ticket.id}: ${ticket.title}`,
        message,
        branch,
        baseRef: baseRefOf(ticket),
        t3Project: input.t3Project,
        modelSelection: input.modelSelection,
        workspace: input.workspace
      })

      const [stored] = yield* db
        .insert(agentStart)
        .values({
          userId: scope.userId,
          clientRequestId: input.clientRequestId,
          projectId: scope.projectId,
          ticketId: ticket.id,
          provider: input.provider,
          locationId: launched.t3Project.id,
          location: launched.t3Project.title,
          threadId: launched.threadId,
          link: launched.link,
          modelSelection: launched.modelSelection,
          startedAt: yield* DateTime.nowAsDate
        })
        .onConflictDoNothing()
        .returning()
        .pipe(Effect.orDie)
      if (stored === undefined) {
        const winner = yield* findStart(scope.userId, input.clientRequestId)
        return toStart(yield* Effect.fromOption(winner).pipe(Effect.orDie))
      }

      yield* recordStart(ticket.id, stored).pipe(
        Effect.onError(() =>
          db
            .delete(agentStart)
            .where(byRequest(scope.userId, input.clientRequestId))
            .pipe(Effect.orDie)
        )
      )
      return toStart(stored)
    },
    Effect.catchTags({
      MarkdownError: (error) => Effect.die(error),
      MalformedTicketDocument: (error) => Effect.die(error)
    })
  )

  const recordFailure = (ticketId: string, error: AgentStartError) =>
    Effect.gen(function* () {
      const scope = yield* ProjectScope
      yield* recordChange(
        ticketId,
        {
          kind: "agent_start_failed",
          provider: "t3code",
          owner: makeUserId(scope.userId),
          error: Predicate.isTagged(error, "T3CodeError")
            ? new T3CodeError({ reason: error.reason })
            : error
        },
        {
          notices: [
            InboxNotice.agentStartFailed({
              userId: scope.userId,
              provider: "t3code",
              error
            })
          ]
        }
      ).pipe(
        Effect.provideService(ActivityActor, ActivityActor.system("t3code"))
      )
    })

  const serviceScope = yield* Effect.scope
  const startAssigned = (ticketId: string) =>
    Effect.gen(function* () {
      const scope = yield* ProjectScope
      const clientRequestId = yield* crypto.randomUUIDv7().pipe(Effect.orDie)
      yield* start(ticketId, { provider: "t3code", clientRequestId }).pipe(
        Effect.provideService(ActivityActor, ActivityActor.user(scope.userId)),
        Effect.catchTags({
          NotFound: () => Effect.void,
          T3CodeNotConnected: (error) => recordFailure(ticketId, error),
          T3CodeReconnectRequired: (error) => recordFailure(ticketId, error),
          T3CodeProjectNotChosen: (error) => recordFailure(ticketId, error),
          T3CodeCannotStartThreads: (error) => recordFailure(ticketId, error),
          T3CodeModelRequired: (error) => recordFailure(ticketId, error),
          T3CodeError: (error) => recordFailure(ticketId, error)
        }),
        Effect.catchCause((cause) =>
          Effect.logError("Agent start from assignment failed", {
            ticketId,
            cause
          })
        ),
        Effect.forkIn(serviceScope)
      )
    })

  return AgentStarts.of({
    list,
    start,
    assignees: {
      connected: (userId) =>
        connections
          .getProfile(userId)
          .pipe(Effect.map((profile) => profile.connected)),
      assigned: startAssigned
    }
  })
})

export const layer = Layer.effect(AgentStarts, make)

export const assigneesLayer = Layer.effect(
  AgentAssignees,
  Effect.gen(function* () {
    const starts = yield* AgentStarts
    return starts.assignees
  })
)
