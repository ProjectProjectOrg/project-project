import { TicketId, TicketLinks } from "@pp/shared"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as SqlClient from "effect/sql/SqlClient"

import {
  type TicketIndexRow,
  decodeTypeKey,
  toGitEntry,
  decodeTicketId
} from "./indexRows"
import type { NestKeyFn } from "./indexSql"
import type { TicketIndexEntry } from "./TicketIndex"

type HydrationFinishedRow = Readonly<{ project_id: string; slug: string }>
type HydrationParentRow = Readonly<{
  project_id: string
  ticket_id: string
  title: string
  type: string | null
}>
type HydrationChildRow = Readonly<{
  project_id: string
  parent: string
  ticket_id: string
  status: string
  sprint_id: string | null
}>
type HydrationRelationRow = Readonly<{
  project_id: string
  from_ticket_id: string
  to_ticket_id: string
  kind: "blocked_by" | "related" | "duplicate_of"
  from_status: string | null
  from_active: boolean | null
  to_status: string | null
  to_active: boolean | null
}>

const compareTicketIds = (
  a: Readonly<{ id: string }>,
  b: Readonly<{ id: string }>
) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

const openCount = (links: TicketLinks["related"]) =>
  links.filter((link) => link.open).length

export class TicketIndexEntries extends Context.Service<
  TicketIndexEntries,
  Readonly<{
    hydrate: (
      rows: ReadonlyArray<TicketIndexRow>,
      nestKeyFn?: NestKeyFn
    ) => Effect.Effect<ReadonlyArray<TicketIndexEntry>>
  }>
>()("@pp/core/tickets/TicketIndexEntries") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  const hydrate = Effect.fn("TicketIndexEntries.hydrate")(function* (
    rows: ReadonlyArray<TicketIndexRow>,
    nestKeyFn?: NestKeyFn
  ) {
    if (rows.length === 0) return [] as ReadonlyArray<TicketIndexEntry>
    const projectIdSet = new Set<string>()
    const ticketIdSet = new Set<string>()
    const rowByKey = new Map<string, TicketIndexRow>()
    const parentInfoByKey = new Map<
      string,
      Readonly<{ title: string; type: string | null }>
    >()
    const missingParentIds = new Set<string>()

    for (const row of rows) {
      projectIdSet.add(row.projectId)
      ticketIdSet.add(row.ticketId)
      const key = `${row.projectId}\0${row.ticketId}`
      rowByKey.set(key, row)
      parentInfoByKey.set(key, { title: row.title, type: row.type })
    }
    for (const row of rows) {
      if (row.parent !== null) {
        const parentKey = `${row.projectId}\0${row.parent}`
        if (!parentInfoByKey.has(parentKey)) {
          missingParentIds.add(row.parent)
        }
      }
    }

    const projectIds = [...projectIdSet]
    const ticketIds = [...ticketIdSet]
    const parentIds = [...missingParentIds]

    const finishedQuery = sql<HydrationFinishedRow>`
      select project_id, slug
      from project_status
      where project_id = any(${projectIds}::uuid[])
        and phase = 'finished'
    `
    const childrenQuery = sql<HydrationChildRow>`
      select project_id, parent, ticket_id, status, sprint_id
      from ticket_index
      where project_id = any(${projectIds}::uuid[])
        and parent = any(${ticketIds}::text[])
        and archived_at is null
    `
    const relationsQuery = sql<HydrationRelationRow>`
      select
        r.project_id,
        r.from_ticket_id,
        r.to_ticket_id,
        r.kind,
        f.status as from_status,
        f.archived_at is null as from_active,
        t.status as to_status,
        t.archived_at is null as to_active
      from ticket_relation_index r
      join ticket_index f
        on f.project_id = r.project_id
        and f.ticket_id = r.from_ticket_id
      join ticket_index t
        on t.project_id = r.project_id
        and t.ticket_id = r.to_ticket_id
      where r.project_id = any(${projectIds}::uuid[])
        and (
          r.from_ticket_id = any(${ticketIds}::text[])
          or r.to_ticket_id = any(${ticketIds}::text[])
        )
    `
    const [finishedRows, childrenRows, relationRows, parentRows] =
      yield* Effect.all(
        [
          finishedQuery,
          childrenQuery,
          relationsQuery,
          parentIds.length === 0
            ? Effect.succeed([] as ReadonlyArray<HydrationParentRow>)
            : sql<HydrationParentRow>`
                select project_id, ticket_id, title, type
                from ticket_index
                where project_id = any(${projectIds}::uuid[])
                  and ticket_id = any(${parentIds}::text[])
              `
        ],
        { concurrency: "unbounded" }
      ).pipe(Effect.orDie)

    const finishedSet = new Set<string>()
    for (const f of finishedRows) {
      finishedSet.add(`${f.project_id}\0${f.slug}`)
    }
    const isFinished = (projectId: string, status: string) =>
      status === "done" || finishedSet.has(`${projectId}\0${status}`)

    for (const p of parentRows) {
      parentInfoByKey.set(`${p.project_id}\0${p.ticket_id}`, {
        title: p.title,
        type: p.type
      })
    }

    const subTotals = new Map<string, number>()
    const subDone = new Map<string, number>()
    const subInSection = new Map<string, number>()
    const parentNestKey = new Map<string, string>()
    if (nestKeyFn !== undefined) {
      for (const [key, row] of rowByKey) {
        parentNestKey.set(key, nestKeyFn(row))
      }
    }

    for (const c of childrenRows) {
      const parentKey = `${c.project_id}\0${c.parent}`
      if (!rowByKey.has(parentKey)) continue
      subTotals.set(parentKey, (subTotals.get(parentKey) ?? 0) + 1)
      if (isFinished(c.project_id, c.status)) {
        subDone.set(parentKey, (subDone.get(parentKey) ?? 0) + 1)
      }
      if (nestKeyFn !== undefined) {
        const childNest = nestKeyFn({
          ticketId: c.ticket_id,
          status: c.status,
          sprintId: c.sprint_id
        })
        if (childNest === parentNestKey.get(parentKey)) {
          subInSection.set(parentKey, (subInSection.get(parentKey) ?? 0) + 1)
        }
      }
    }

    const blockedByMap = new Map<
      string,
      Array<Readonly<{ id: TicketId; open: boolean }>>
    >()
    const blockingMap = new Map<
      string,
      Array<Readonly<{ id: TicketId; open: boolean }>>
    >()
    const relatedMap = new Map<string, Map<string, boolean>>()
    const duplicateCounts = new Map<string, number>()

    for (const r of relationRows) {
      const fromKey = `${r.project_id}\0${r.from_ticket_id}`
      const toKey = `${r.project_id}\0${r.to_ticket_id}`
      if (r.kind === "blocked_by") {
        if (rowByKey.has(fromKey) && r.to_status !== null) {
          const list = blockedByMap.get(fromKey) ?? []
          list.push({
            id: decodeTicketId(r.to_ticket_id),
            open: Boolean(r.to_active) && !isFinished(r.project_id, r.to_status)
          })
          blockedByMap.set(fromKey, list)
        }
        if (rowByKey.has(toKey) && r.from_status !== null) {
          const list = blockingMap.get(toKey) ?? []
          list.push({
            id: decodeTicketId(r.from_ticket_id),
            open:
              Boolean(r.from_active) && !isFinished(r.project_id, r.from_status)
          })
          blockingMap.set(toKey, list)
        }
      } else if (r.kind === "related") {
        if (rowByKey.has(fromKey) && r.to_status !== null) {
          let map = relatedMap.get(fromKey)
          if (map === undefined) {
            map = new Map()
            relatedMap.set(fromKey, map)
          }
          map.set(r.to_ticket_id, Boolean(r.to_active))
        }
        if (rowByKey.has(toKey) && r.from_status !== null) {
          let map = relatedMap.get(toKey)
          if (map === undefined) {
            map = new Map()
            relatedMap.set(toKey, map)
          }
          map.set(r.from_ticket_id, Boolean(r.from_active))
        }
      } else if (r.kind === "duplicate_of") {
        if (rowByKey.has(toKey) && r.from_status !== null) {
          duplicateCounts.set(toKey, (duplicateCounts.get(toKey) ?? 0) + 1)
        }
      }
    }

    return rows.map((row) => {
      const key = `${row.projectId}\0${row.ticketId}`
      const parentInfo =
        row.parent === null
          ? undefined
          : parentInfoByKey.get(`${row.projectId}\0${row.parent}`)
      const blockedBy = (blockedByMap.get(key) ?? []).toSorted(compareTicketIds)
      const blocking = (blockingMap.get(key) ?? []).toSorted(compareTicketIds)
      const relEntries = relatedMap.get(key)
      const related =
        relEntries === undefined
          ? []
          : [...relEntries.entries()]
              .map(([id, open]) => ({ id: decodeTicketId(id), open }))
              .toSorted(compareTicketIds)
      const links: TicketLinks = { blockedBy, blocking, related }
      return {
        ...toGitEntry(row),
        parent:
          row.parent === null || parentInfo === undefined
            ? null
            : {
                id: decodeTicketId(row.parent),
                title: parentInfo.title,
                type: Option.getOrNull(decodeTypeKey(parentInfo.type))
              },
        subTicketCount: subTotals.get(key) ?? 0,
        subTicketDoneCount: subDone.get(key) ?? 0,
        ...(nestKeyFn === undefined
          ? null
          : { subTicketsInSection: subInSection.get(key) ?? 0 }),
        openBlockerCount: openCount(blockedBy),
        openBlockingCount: openCount(blocking),
        relatedCount: openCount(related),
        duplicateCount: duplicateCounts.get(key) ?? 0,
        links
      } satisfies TicketIndexEntry
    })
  })

  return TicketIndexEntries.of({ hydrate })
})

export const layer = Layer.effect(TicketIndexEntries, make)
