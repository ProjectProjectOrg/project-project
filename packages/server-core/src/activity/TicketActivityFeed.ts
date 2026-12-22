import { Db } from "@pp/db"
import { ticketActivity } from "@pp/db/schema"
import {
  activityPeople,
  GIT_ACTIVITY_KINDS,
  NotFound,
  TicketActivityChange,
  type TicketId,
  decodeCursor,
  encodeCursor,
  ProjectScope,
  TICKET_ACTIVITY_PAGE_SIZE,
  Validation,
  type TicketActivityEntry,
  type TicketActivityKind,
  type TicketActivityPage,
  type UserSummary
} from "@pp/shared"
import { and, desc, eq, inArray, lte, notInArray, sql } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"

import type * as Markdown from "../markdown/Markdown"
import * as TicketDocs from "../tickets/TicketDocs"
import type { TicketDocumentReader } from "../tickets/TicketView"
import * as Users from "../users/Users"
import { actorOf, presentActor, storedActorUserId } from "./actorRow"
import { coalesceActivity } from "./coalesce"
import * as TicketActivity from "./TicketActivity"

export class TicketActivityFeed extends Context.Service<
  TicketActivityFeed,
  Readonly<{
    list: (
      ticketId: string,
      cursor: string | undefined
    ) => Effect.Effect<
      TicketActivityPage,
      | NotFound
      | Validation
      | Markdown.MarkdownError
      | TicketDocs.MalformedTicketDocument,
      ProjectScope
    >
    prepareList: (
      ticketIds: ReadonlyArray<TicketId>,
      read: TicketDocumentReader
    ) => Effect.Effect<
      (
        ticketId: TicketId
      ) => Effect.Effect<
        TicketActivityPage,
        NotFound | Markdown.MarkdownError | TicketDocs.MalformedTicketDocument
      >,
      never,
      ProjectScope
    >
  }>
>()("@pp/server-core/activity/TicketActivityFeed") {}

const parseCursor = (cursor: string | undefined) =>
  cursor === undefined
    ? Effect.succeed(null)
    : Effect.try({
        try: () => {
          const payload = decodeCursor(cursor)
          const seq = Number(payload.id)
          if (!Number.isSafeInteger(seq)) throw new Error("invalid seq")
          return {
            seq,
            occurredAt: DateTime.toDate(DateTime.makeUnsafe(payload.sort))
          }
        },
        catch: () => new Validation({ reason: "invalid_cursor" })
      })

const cursorOf = (entry: TicketActivity.StoredTicketActivity) =>
  encodeCursor({
    id: String(entry.seq),
    sort: DateTime.formatIso(DateTime.fromDateUnsafe(entry.occurredAt))
  })

const decodeChange = Schema.decodeUnknownSync(TicketActivityChange)

const hiddenKindsFor = (scope: ProjectScope["Service"]) =>
  [
    ...(scope.permissions.can({ github: ["read"] }) ? [] : GIT_ACTIVITY_KINDS),
    ...(scope.permissions.can({ ticket: ["read_due_history"] })
      ? []
      : ["due_changed" as const])
  ] satisfies ReadonlyArray<TicketActivityKind>

const firstPage = (
  rows: ReadonlyArray<TicketActivity.StoredTicketActivity>
) => {
  const page = rows.slice(0, TICKET_ACTIVITY_PAGE_SIZE)
  return {
    hasMore: rows.length > TICKET_ACTIVITY_PAGE_SIZE,
    page,
    visible: coalesceActivity(page)
  }
}

type Page = ReturnType<typeof firstPage>

const mentionedIdsOf = ({ visible }: Page) =>
  visible.flatMap((entry) => activityPeople(entry.change))

const peopleIdsOf = (page: Page, ticket: TicketDocs.TicketDocument) => [
  ...page.visible.flatMap((entry) => {
    const id = storedActorUserId(entry.actor)
    return id === null ? [] : [id]
  }),
  ...mentionedIdsOf(page),
  ...(page.hasMore ? [] : [ticket.createdBy])
]

const present = (
  page: Page,
  ticket: TicketDocs.TicketDocument,
  found: ReadonlyArray<UserSummary>
) => {
  const byId = new Map<string, UserSummary>(
    found.map((user) => [user.id, user])
  )
  const items: Array<TicketActivityEntry> = page.visible.flatMap((entry) => {
    const actor = presentActor(entry.actor, byId)
    return actor === null
      ? []
      : [
          {
            kind: "change" as const,
            id: entry.id,
            occurredAt: entry.occurredAt,
            actor,
            cause: entry.cause,
            change: entry.change
          }
        ]
  })
  if (!page.hasMore) {
    const creator = byId.get(ticket.createdBy)
    items.push({
      kind: "created",
      id: "created",
      occurredAt: ticket.createdAt,
      actor: creator === undefined ? null : { kind: "user", user: creator },
      splitFrom: ticket.splitFrom ?? null
    })
  }
  const last = page.page.at(-1)
  const mentioned = new Set<string>(mentionedIdsOf(page))
  return {
    items,
    people: found.filter((user) => mentioned.has(user.id)),
    nextCursor: page.hasMore && last !== undefined ? cursorOf(last) : null
  } satisfies TicketActivityPage
}

const make = Effect.gen(function* () {
  const db = yield* Db
  const activity = yield* TicketActivity.TicketActivity
  const ticketDocs = yield* TicketDocs.TicketDocs
  const users = yield* Users.Users

  const list = Effect.fn("TicketActivityFeed.list")(function* (
    ticketId: string,
    cursor: string | undefined
  ) {
    const scope = yield* ProjectScope
    const [ticket, rows] = yield* Effect.all(
      [
        ticketDocs.read(scope.orgSlug, scope.slug, ticketId),
        Effect.exit(
          Effect.flatMap(parseCursor(cursor), (before) =>
            activity.page(
              scope.projectId,
              ticketId,
              before,
              TICKET_ACTIVITY_PAGE_SIZE + 1,
              hiddenKindsFor(scope)
            )
          )
        )
      ],
      { concurrency: "unbounded" }
    )
    const page = firstPage(yield* rows)
    const found = yield* users.findManyByIds([
      ...new Set(peopleIdsOf(page, ticket))
    ])
    return present(page, ticket, found)
  })

  const firstPages = (
    projectId: string,
    ticketIds: ReadonlyArray<string>,
    hiddenKinds: ReadonlyArray<TicketActivityKind>
  ) => {
    const ranked = db
      .select({
        id: ticketActivity.id,
        position: sql<number>`row_number() over (
          partition by ${ticketActivity.ticketId}
          order by ${ticketActivity.occurredAt} desc, ${ticketActivity.seq} desc
        )`.as("position")
      })
      .from(ticketActivity)
      .where(
        and(
          eq(ticketActivity.projectId, projectId),
          inArray(ticketActivity.ticketId, [...ticketIds]),
          notInArray(sql<string>`${ticketActivity.change}->>'kind'`, [
            ...hiddenKinds
          ])
        )
      )
      .as("ranked")
    return db
      .select()
      .from(ticketActivity)
      .where(
        inArray(
          ticketActivity.id,
          db
            .select({ id: ranked.id })
            .from(ranked)
            .where(lte(ranked.position, TICKET_ACTIVITY_PAGE_SIZE + 1))
        )
      )
      .orderBy(desc(ticketActivity.occurredAt), desc(ticketActivity.seq))
      .pipe(
        Effect.orDie,
        Effect.map((rows) => {
          const byTicket = new Map<
            string,
            Array<TicketActivity.StoredTicketActivity>
          >()
          for (const row of rows)
            byTicket.set(row.ticketId, [
              ...(byTicket.get(row.ticketId) ?? []),
              {
                id: row.id,
                seq: row.seq,
                occurredAt: row.occurredAt,
                actor: actorOf(row),
                cause: row.cause,
                change: decodeChange(row.change)
              }
            ])
          return byTicket
        })
      )
  }

  const prepareList = Effect.fn("TicketActivityFeed.prepareList")(function* (
    ticketIds: ReadonlyArray<TicketId>,
    read: TicketDocumentReader
  ) {
    const scope = yield* ProjectScope
    const [rows, tickets] = yield* Effect.all(
      [
        ticketIds.length === 0
          ? Effect.succeed(
              new Map<string, Array<TicketActivity.StoredTicketActivity>>()
            )
          : firstPages(scope.projectId, ticketIds, hiddenKindsFor(scope)),
        Effect.forEach(
          ticketIds,
          (ticketId) =>
            Effect.map(
              Effect.exit(read(ticketId)),
              (ticket) => [ticketId, ticket] as const
            ),
          { concurrency: 8 }
        )
      ],
      { concurrency: "unbounded" }
    )
    const pages = new Map(
      tickets.map(([ticketId, ticket]) => [
        ticketId,
        { ticket, page: firstPage(rows.get(ticketId) ?? []) }
      ])
    )
    const found = yield* users.findManyByIds([
      ...new Set(
        [...pages.values()].flatMap(({ ticket, page }) =>
          Exit.isSuccess(ticket) ? peopleIdsOf(page, ticket.value) : []
        )
      )
    ])
    return (ticketId: TicketId) => {
      const prepared = pages.get(ticketId)
      return prepared === undefined
        ? Effect.fail(new NotFound())
        : Effect.map(prepared.ticket, (ticket) =>
            present(prepared.page, ticket, found)
          )
    }
  })

  return TicketActivityFeed.of({ list, prepareList })
})

export const layer = Layer.effect(TicketActivityFeed, make)
