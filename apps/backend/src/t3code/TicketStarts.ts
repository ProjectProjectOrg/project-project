import { Db } from "@pp/db"
import { projectIndex, t3codeTicketStart } from "@pp/db/schema"
import { T3CodeHost } from "@pp/integration-t3code/Host"
import { T3CodeLauncher, type LaunchError } from "@pp/integration-t3code/Launch"
import { T3CodeLaunchSettings } from "@pp/integration-t3code/LaunchSettings"
import { TicketActivity } from "@pp/server-core/activity/TicketActivity"
import * as KeyedLock from "@pp/server-core/locks/KeyedLock"
import * as TicketDocs from "@pp/server-core/tickets/TicketDocs"
import * as TicketQueries from "@pp/server-core/tickets/TicketQueries"
import {
  type ActivityActor,
  DEFAULT_T3CODE_PROMPT_TEMPLATE,
  NotFound,
  ProjectScope,
  renderT3CodePrompt,
  ticketPromptValues,
  type StartT3CodeTicketInput,
  suggestedBranchName,
  type T3CodeTicketStart,
  type TicketDetail
} from "@pp/shared"
import { and, eq } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"

type StartRow = typeof t3codeTicketStart.$inferSelect

const toStart = (row: StartRow) =>
  ({
    threadId: row.threadId,
    link: row.link,
    t3ProjectTitle: row.t3ProjectTitle,
    startedAt: DateTime.fromDateUnsafe(row.startedAt)
  }) satisfies T3CodeTicketStart

// A linked branch continues where it is. A new one starts from the remote's
// default branch: the T3 Code project can be another repository than the
// project's, so its base branch name may not exist there.
const baseRefOf = (ticket: TicketDetail) =>
  ticket.branch === null ? "origin/HEAD" : `origin/${ticket.branch}`

const byRequest = (userId: string, clientRequestId: string) =>
  and(
    eq(t3codeTicketStart.userId, userId),
    eq(t3codeTicketStart.clientRequestId, clientRequestId)
  )

export class T3CodeTicketStarts extends Context.Service<
  T3CodeTicketStarts,
  Readonly<{
    /**
     * Starts a ticket in the caller's own T3 Code: fills their prompt with
     * the ticket, launches the thread, stores it and records it in the
     * ticket's activity. A retry with the same request id returns the stored
     * start. The ticket's status and assignees are left alone.
     */
    start: (
      ticketId: string,
      input: StartT3CodeTicketInput
    ) => Effect.Effect<
      T3CodeTicketStart,
      LaunchError | NotFound,
      ProjectScope | ActivityActor
    >
  }>
>()("@pp/backend/t3code/TicketStarts/T3CodeTicketStarts") {}

const make = Effect.gen(function* () {
  const db = yield* Db
  const host = yield* T3CodeHost
  const queries = yield* TicketQueries.TicketQueries
  const docs = yield* TicketDocs.TicketDocs
  const activity = yield* TicketActivity
  const settings = yield* T3CodeLaunchSettings
  const launcher = yield* T3CodeLauncher
  const keyedLock = yield* KeyedLock.KeyedLock

  const findStart = Effect.fn("T3CodeTicketStarts.findStart")(function* (
    userId: string,
    clientRequestId: string
  ) {
    const rows = yield* db
      .select()
      .from(t3codeTicketStart)
      .where(byRequest(userId, clientRequestId))
      .limit(1)
      .pipe(Effect.orDie)
    return Option.fromNullishOr(rows[0])
  })

  const promptFor = Effect.fn("T3CodeTicketStarts.promptFor")(function* (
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

  // The start doesn't change the ticket's file, so its activity is recorded
  // against the file as it is.
  const recordStart = Effect.fn("T3CodeTicketStarts.recordStart")(function* (
    ticketId: string,
    row: StartRow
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
          [
            {
              ticketId: current.id,
              change: {
                kind: "t3code_started",
                threadId: row.threadId,
                link: row.link,
                t3Project: row.t3ProjectTitle
              }
            }
          ],
          null,
          Effect.void
        )
      })
    )
  })

  const start = Effect.fn("T3CodeTicketStarts.start")(
    function* (ticketId: string, input: StartT3CodeTicketInput) {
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
        .insert(t3codeTicketStart)
        .values({
          userId: scope.userId,
          clientRequestId: input.clientRequestId,
          projectId: scope.projectId,
          ticketId: ticket.id,
          t3ProjectId: launched.t3ProjectId,
          t3ProjectTitle: launched.t3ProjectTitle,
          threadId: launched.threadId,
          link: launched.link,
          startedAt: yield* DateTime.nowAsDate
        })
        .onConflictDoNothing()
        .returning()
        .pipe(Effect.orDie)
      // A concurrent retry stored it first, and records its activity.
      if (stored === undefined) {
        const winner = yield* findStart(scope.userId, input.clientRequestId)
        return toStart(yield* Effect.fromOption(winner).pipe(Effect.orDie))
      }

      // Without its activity the start is undone, so a retry records it; T3
      // Code returns the same thread for the same request id.
      yield* recordStart(ticket.id, stored).pipe(
        Effect.onError(() =>
          db
            .delete(t3codeTicketStart)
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

  return T3CodeTicketStarts.of({ start })
})

export const layer = Layer.effect(T3CodeTicketStarts, make)
