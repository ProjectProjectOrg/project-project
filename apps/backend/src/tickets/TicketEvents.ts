import { PgClient } from "@effect/sql-pg"
import { ProjectChange, TicketId } from "@pp/shared"
import type { Done } from "effect/Cause"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Latch from "effect/Latch"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Queue from "effect/Queue"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"

import { sharedRevalidation } from "./liveStream"

const channel = "project_sync"
const accountLimit = 32
const pendingLimit = 64
const batchWindow = Duration.millis(50)

const decodeProject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ project: Schema.String }))
)
const decodeChange = Schema.decodeUnknownOption(
  Schema.fromJsonString(ProjectChange)
)
const decodeNotification = (payload: string) =>
  Option.all({
    project: Option.map(decodeProject(payload), ({ project }) => project),
    change: decodeChange(payload)
  })

const everything = { kind: "project", id: null } satisfies ProjectChange
const changeKey = ({ kind, id }: ProjectChange) => `${kind}/${id ?? ""}`

type Pending = Map<string, ProjectChange>

type Subscriber = Readonly<{
  wake: Queue.Queue<void, Done>
  pending: Pending
}>

type Project = Readonly<{
  subscribers: Set<Subscriber>
  pending: Pending
}>

const collect = (pending: Pending, change: ProjectChange, limit: number) => {
  if (pending.has(changeKey(everything))) return
  if (change.kind === "project" || pending.size >= limit) {
    pending.clear()
    pending.set(changeKey(everything), everything)
    return
  }
  pending.set(changeKey(change), change)
}

const deliver = (
  { pending, wake }: Subscriber,
  changes: ReadonlyArray<ProjectChange>
) => {
  const limit = pending.size === 0 ? Infinity : pendingLimit
  for (const change of changes) collect(pending, change, limit)
  Queue.offerUnsafe(wake, undefined)
}

const drain = (pending: Pending) => {
  const changes = [...pending.values()]
  pending.clear()
  return changes
}

export class TicketEvents extends Context.Service<
  TicketEvents,
  Readonly<{
    subscribe: (
      projectId: string,
      account: string
    ) => Effect.Effect<
      Stream.Stream<ReadonlyArray<ProjectChange>> | null,
      never,
      Scope.Scope
    >
    reserve: (account: string) => Effect.Effect<boolean, never, Scope.Scope>
    revalidating: (
      key: string,
      check: Effect.Effect<boolean>
    ) => Effect.Effect<Effect.Effect<boolean>, never, Scope.Scope>
  }>
>()("@pp/backend/tickets/TicketEvents") {}

const make = Effect.gen(function* () {
  const pg = yield* PgClient.PgClient
  const listening = yield* Latch.make()
  const projects = new Map<string, Project>()
  const flushing = new Set<Project>()
  const accounts = new Map<string, number>()
  const layerScope = yield* Effect.scope
  const revalidating = yield* sharedRevalidation

  const expand = Effect.fn("TicketEvents.expand")(function* (
    project: string,
    changes: ReadonlyArray<ProjectChange>
  ) {
    const ids = changes.flatMap(({ kind, id }) =>
      kind === "tickets" && id !== null ? [id] : []
    )
    if (ids.length === 0) return changes
    const peers = yield* pg<{ id: string }>`
      SELECT parent AS id FROM ticket_index
      WHERE project_id = ${project} AND ticket_id IN ${pg.in(ids)} AND parent IS NOT NULL
      UNION SELECT ticket_id FROM ticket_index
      WHERE project_id = ${project} AND parent IN ${pg.in(ids)}
      UNION SELECT to_ticket_id FROM ticket_relation_index
      WHERE project_id = ${project} AND from_ticket_id IN ${pg.in(ids)}
      UNION SELECT from_ticket_id FROM ticket_relation_index
      WHERE project_id = ${project} AND to_ticket_id IN ${pg.in(ids)}
    `
    const known = new Set(ids)
    const expanded = [...changes]
    for (const row of peers) {
      const id = TicketId.make(row.id)
      if (!known.has(id)) expanded.push({ kind: "tickets", id })
    }
    return expanded
  })

  const reserve = (account: string) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const held = accounts.get(account) ?? 0
        if (held >= accountLimit) return false
        accounts.set(account, held + 1)
        return true
      }),
      (reserved) =>
        Effect.sync(() => {
          if (!reserved) return
          const held = accounts.get(account) ?? 1
          if (held === 1) accounts.delete(account)
          else accounts.set(account, held - 1)
        })
    )

  const subscribe = Effect.fn("TicketEvents.subscribe")(function* (
    projectId: string,
    account: string
  ) {
    const subscriber: Subscriber = {
      wake: yield* Queue.sliding<void, Done>(1),
      pending: new Map()
    }
    yield* listening.await
    if (!(yield* reserve(account))) return null
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const project = projects.get(projectId) ?? {
          subscribers: new Set<Subscriber>(),
          pending: new Map()
        }
        projects.set(projectId, project)
        project.subscribers.add(subscriber)
      }),
      () =>
        Effect.sync(() => {
          const project = projects.get(projectId)
          project?.subscribers.delete(subscriber)
          if (project?.subscribers.size === 0) projects.delete(projectId)
          Queue.shutdownUnsafe(subscriber.wake)
        })
    )
    return Stream.fromQueue(subscriber.wake).pipe(
      Stream.map(() => drain(subscriber.pending)),
      Stream.filter((changes) => changes.length > 0)
    )
  })

  const flush: (projectId: string, project: Project) => Effect.Effect<void> = (
    projectId,
    project
  ) =>
    Effect.sleep(batchWindow).pipe(
      Effect.andThen(() => expand(projectId, drain(project.pending))),
      Effect.catch(() => Effect.succeed([everything])),
      Effect.flatMap((changes) =>
        Effect.suspend(() => {
          if (changes.length > 0)
            for (const subscriber of project.subscribers)
              deliver(subscriber, changes)
          if (project.pending.size > 0) return flush(projectId, project)
          flushing.delete(project)
          return Effect.void
        })
      )
    )

  const notify = (projectId: string, change: ProjectChange) =>
    Effect.suspend(() => {
      const project = projects.get(projectId)
      if (project === undefined) return Effect.void
      collect(project.pending, change, pendingLimit)
      if (flushing.has(project)) return Effect.void
      flushing.add(project)
      return Effect.forkIn(flush(projectId, project), layerScope).pipe(
        Effect.asVoid
      )
    })

  const disconnect = () => {
    listening.closeUnsafe()
    for (const project of projects.values())
      for (const subscriber of project.subscribers)
        Queue.endUnsafe(subscriber.wake)
  }
  const listen = Effect.gen(function* () {
    const notifications = yield* pg.listen(channel)
    listening.openUnsafe()
    return yield* Effect.forever(
      Effect.flatMap(Queue.take(notifications), ({ payload }) =>
        Option.match(decodeNotification(payload), {
          onNone: () =>
            Effect.logWarning("Ignoring malformed project notification", {
              payload
            }),
          onSome: ({ project, change }) => notify(project, change)
        })
      )
    )
  }).pipe(
    Effect.scoped,
    Effect.tapError((error) =>
      Effect.sync(disconnect).pipe(
        Effect.andThen(
          Effect.logWarning("Ticket notification listener disconnected", error)
        )
      )
    ),
    Effect.retry(
      Schedule.exponential("250 millis").pipe(
        Schedule.modifyDelay(({ duration }) =>
          Effect.succeed(Duration.min(duration, Duration.seconds(10)))
        ),
        Schedule.jittered
      )
    ),
    Effect.forkScoped
  )
  yield* listen
  return TicketEvents.of({ subscribe, reserve, revalidating })
})

export const layer = Layer.effect(TicketEvents, make)
