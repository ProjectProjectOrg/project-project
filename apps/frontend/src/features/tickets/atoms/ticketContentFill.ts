import {
  TICKET_CONTENT_BATCH_LIMIT,
  TicketContent,
  TicketContentKinds,
  TicketContentLine,
  type TicketId
} from "@pp/shared"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Reactivity from "effect/reactivity/Reactivity"

import { Api } from "@/api/Api"
import { Keys, projectScope } from "@/api/keys"
import { preloadQueryByKey, querySerializationKey } from "@/api/query"
import { fireMutation } from "@/api/viewMutation"
import {
  commentsQuery,
  commentsRequest
} from "@/features/comments/atoms/comments"
import {
  subscribersQuery,
  ticketSubscribersRequest
} from "@/features/subscriptions/atoms/ticketSubscribers"

import { rememberPreloaded, ticketContentKey } from "../lib/ticketContent"
import {
  childTickets,
  childTicketsPage,
  childTicketsRequest
} from "./childTickets"
import {
  ticketActivityFirstPage,
  ticketActivityRequest
} from "./ticketActivity"
import { ticketQuery, ticketRequest } from "./ticketDetail"

export const PRELOADED_TICKET_LIMIT = 300
// Everything a ticket page shows; a chip's summary is part of its detail.
const fillKinds = TicketContentKinds.filter((kind) => kind !== "Summary")
export const FILL_AHEAD = 30

type ProjectParams = Readonly<{ orgSlug: string; slug: string }>

type FillRequest = Readonly<{
  params: ProjectParams
  ids: ReadonlyArray<TicketId>
}>

type Preloaded = Readonly<{
  unregister: () => void
  keys: ReadonlyArray<string>
}>

type FillState = Readonly<{
  preloaded: Map<string, Preloaded>
  queued: Map<string, Set<TicketId>>
  dirty: Set<string>
  pending: Set<string>
  pendingChildren: Map<string, Promise<unknown>>
  kept: Map<string, Readonly<{ params: ProjectParams; ids: Set<TicketId> }>>
}>

const states = new WeakMap<AtomRegistry.AtomRegistry, FillState>()

const stateOf = (registry: AtomRegistry.AtomRegistry) => {
  const known = states.get(registry)
  if (known !== undefined) return known
  const state: FillState = {
    preloaded: new Map(),
    queued: new Map(),
    dirty: new Set(),
    pending: new Set(),
    pendingChildren: new Map(),
    kept: new Map()
  }
  states.set(registry, state)
  return state
}

const keptIn = (registry: AtomRegistry.AtomRegistry, params: ProjectParams) => {
  const { kept } = stateOf(registry)
  const scope = projectScope(params.orgSlug, params.slug)
  const known = kept.get(scope)
  if (known !== undefined) return known.ids
  const ids = new Set<TicketId>()
  kept.set(scope, { params, ids })
  return ids
}

const preloadContent = (
  registry: AtomRegistry.AtomRegistry,
  { orgSlug, slug }: ProjectParams,
  id: TicketId,
  content: TicketContent
) => {
  const contentKey = ticketContentKey({ orgSlug, slug, id })
  return TicketContent.match(content, {
    Detail: ({ value }) =>
      preloadQueryByKey(registry, "tickets", "get", contentKey, value, () =>
        ticketQuery(ticketRequest(orgSlug, slug, id))
      ),
    Comments: ({ value }) =>
      preloadQueryByKey(
        registry,
        "ticketComments",
        "list",
        contentKey,
        value,
        () => commentsQuery(commentsRequest(orgSlug, slug, id))
      ),
    Activity: ({ value }) =>
      preloadQueryByKey(
        registry,
        "ticketActivity",
        "list",
        contentKey,
        value,
        () => ticketActivityFirstPage(ticketActivityRequest(orgSlug, slug, id))
      ),
    Subscribers: ({ value }) =>
      preloadQueryByKey(
        registry,
        "ticketSubscriptions",
        "list",
        contentKey,
        value,
        () => subscribersQuery(ticketSubscribersRequest(orgSlug, slug, id))
      ),
    Children: ({ value }) =>
      preloadQueryByKey(registry, "tickets", "list", contentKey, value, () =>
        childTicketsPage(childTicketsRequest(orgSlug, slug, id), undefined)
      ),
    // Chips ask for summaries themselves (ticketSummary); a fill has the
    // detail already.
    Summary: () => null
  })
}

const preloadWatch = Atom.family(
  ({ params, id }: Readonly<{ params: ProjectParams; id: TicketId }>) =>
    Api.runtime
      .atom(
        Effect.gen(function* () {
          const registry = yield* AtomRegistry.AtomRegistry
          const reactivity = yield* Reactivity.Reactivity
          const scope = projectScope(params.orgSlug, params.slug)
          const unregister = reactivity.registerUnsafe(
            [
              Keys.ticket(scope, id),
              Keys.comments(scope, id),
              Keys.ticketSubscribers(scope, id),
              Keys.projectResync(scope),
              Keys.orgMembers(params.orgSlug),
              Keys.orgLibrary(params.orgSlug),
              Keys.projectLibrary(scope)
            ],
            () => refreshPreloaded(registry, params, id)
          )
          yield* Effect.addFinalizer(() => Effect.sync(unregister))
        })
      )
      .pipe(Atom.setIdleTTL(0))
)

const contentFill = Atom.family((req: FillRequest) =>
  Api.runtime.fn(
    Effect.fnUntraced(function* (_: void, get: Atom.FnContext) {
      const lines = yield* Api.use((client) =>
        client.tickets.content({
          params: req.params,
          payload: { ids: req.ids, kinds: fillKinds }
        })
      )
      const { preloaded } = stateOf(get.registry)
      const loaded = new Map<TicketId, Array<string>>()
      for (const line of lines) {
        if (!TicketContentLine.guards.Found(line)) continue
        const key = preloadContent(
          get.registry,
          req.params,
          line.id,
          line.content
        )
        if (key === null) continue
        const keys = loaded.get(line.id) ?? []
        keys.push(key)
        loaded.set(line.id, keys)
      }
      for (const [id, keys] of loaded) {
        const key = ticketContentKey({ ...req.params, id })
        const unregister =
          preloaded.get(key)?.unregister ??
          get.registry.mount(preloadWatch({ params: req.params, id }))
        const evicted = rememberPreloaded(
          preloaded,
          ticketContentKey({ ...req.params, id }),
          { keys, unregister },
          PRELOADED_TICKET_LIMIT
        )
        for (const entry of evicted) entry.unregister()
        for (const stale of evicted.flatMap((entry) => entry.keys))
          get.registry.preloadedSerializable.delete(stale)
      }
      for (const id of req.ids) {
        if (loaded.has(id)) continue
        const key = ticketContentKey({ ...req.params, id })
        for (const stale of preloaded.get(key)?.keys ?? [])
          get.registry.preloadedSerializable.delete(stale)
        preloaded.get(key)?.unregister()
        preloaded.delete(key)
      }
    })
  )
)

const childrenFill = Atom.family((req: FillRequest) =>
  Api.runtime.fn(
    Effect.fnUntraced(function* (_: void, get: Atom.FnContext) {
      const reactivity = yield* Reactivity.Reactivity
      const scope = projectScope(req.params.orgSlug, req.params.slug)
      const changed = new Set<TicketId>()
      const stops = req.ids.map((id) =>
        reactivity.registerUnsafe(
          [
            Keys.ticket(scope, id),
            Keys.projectResync(scope),
            Keys.orgMembers(req.params.orgSlug)
          ],
          () => changed.add(id)
        )
      )
      const lines = yield* Api.use((client) =>
        client.tickets.content({
          params: req.params,
          payload: { ids: req.ids, kinds: ["Children"] }
        })
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            for (const stop of stops) stop()
          })
        )
      )
      const { preloaded } = stateOf(get.registry)
      const paged: Array<TicketId> = []
      for (const line of lines) {
        if (
          !TicketContentLine.guards.Found(line) ||
          !TicketContent.guards.Children(line.content)
        )
          continue
        const contentKey = ticketContentKey({ ...req.params, id: line.id })
        const key = preloadQueryByKey(
          get.registry,
          "tickets",
          "list",
          contentKey,
          line.content.value,
          () =>
            childTicketsPage(
              childTicketsRequest(req.params.orgSlug, req.params.slug, line.id),
              undefined
            ),
          { fresh: !changed.has(line.id) }
        )
        if (key === null) continue
        if (line.content.value.nextCursor !== null) paged.push(line.id)
        const existing = preloaded.get(contentKey)
        const unregister =
          existing?.unregister ??
          get.registry.mount(preloadWatch({ params: req.params, id: line.id }))
        const keys =
          existing === undefined
            ? [key]
            : existing.keys.includes(key)
              ? existing.keys
              : [...existing.keys, key]
        const evicted = rememberPreloaded(
          preloaded,
          contentKey,
          { keys, unregister },
          PRELOADED_TICKET_LIMIT
        )
        for (const entry of evicted) entry.unregister()
        for (const stale of evicted.flatMap((entry) => entry.keys))
          get.registry.preloadedSerializable.delete(stale)
      }
      yield* Effect.forEach(
        paged,
        (id) =>
          AtomRegistry.getResult(
            get.registry,
            childTickets(
              childTicketsRequest(req.params.orgSlug, req.params.slug, id)
            )
          ).pipe(Effect.ignore),
        { concurrency: "unbounded", discard: true }
      )
    })
  )
)

const childrenInMemory = (
  registry: AtomRegistry.AtomRegistry,
  { orgSlug, slug }: ProjectParams,
  id: TicketId
) => {
  const contentKey = ticketContentKey({ orgSlug, slug, id })
  if (stateOf(registry).pendingChildren.has(contentKey)) return false
  const key = querySerializationKey("tickets", "list", contentKey)
  const node = registry.getNodes().get(key)
  if (node !== undefined)
    return Option.exists(
      node.valueOption(),
      (value) =>
        !AsyncResult.isAsyncResult(value) || !AsyncResult.isInitial(value)
    )
  return registry.preloadedSerializable.has(key)
}

export const hasAllChildrenInMemory = (
  registry: AtomRegistry.AtomRegistry,
  params: ProjectParams,
  ids: ReadonlyArray<TicketId>
) => ids.every((id) => childrenInMemory(registry, params, id))

export const fillTicketChildren = (
  registry: AtomRegistry.AtomRegistry,
  params: ProjectParams,
  ids: Iterable<TicketId>
) => {
  const { pendingChildren } = stateOf(registry)
  const missing: Array<TicketId> = []
  const waits: Array<Promise<unknown>> = []
  for (const id of new Set(ids)) {
    if (childrenInMemory(registry, params, id)) continue
    const key = ticketContentKey({ ...params, id })
    const inFlight = pendingChildren.get(key)
    if (inFlight !== undefined) {
      waits.push(inFlight)
      continue
    }
    missing.push(id)
  }
  for (
    let start = 0;
    start < missing.length;
    start += TICKET_CONTENT_BATCH_LIMIT
  ) {
    const batch = missing.slice(start, start + TICKET_CONTENT_BATCH_LIMIT)
    const keys = batch.map((id) => ticketContentKey({ ...params, id }))
    const run = fireMutation(
      registry,
      childrenFill({ params, ids: batch }),
      undefined
    ).finally(() => {
      for (const key of keys) pendingChildren.delete(key)
    })
    for (const key of keys) pendingChildren.set(key, run)
    waits.push(run)
  }
  return waits.length === 0 ? null : Promise.all(waits).then(() => undefined)
}

const inMemory = (
  registry: AtomRegistry.AtomRegistry,
  { orgSlug, slug }: ProjectParams,
  id: TicketId
) => {
  const contentKey = ticketContentKey({ orgSlug, slug, id })
  const detailKey = querySerializationKey("tickets", "get", contentKey)
  const commentsKey = querySerializationKey(
    "ticketComments",
    "list",
    contentKey
  )
  return (
    (registry.getNodes().has(detailKey) ||
      registry.preloadedSerializable.has(detailKey)) &&
    (registry.getNodes().has(commentsKey) ||
      registry.preloadedSerializable.has(commentsKey))
  )
}

const requestFill = (
  registry: AtomRegistry.AtomRegistry,
  params: ProjectParams,
  ids: ReadonlyArray<TicketId>
) => {
  const { pending, dirty } = stateOf(registry)
  const wanted = ids.filter(
    (id) => !pending.has(ticketContentKey({ ...params, id }))
  )
  for (
    let start = 0;
    start < wanted.length;
    start += TICKET_CONTENT_BATCH_LIMIT
  ) {
    const batch = wanted.slice(start, start + TICKET_CONTENT_BATCH_LIMIT)
    const keys = batch.map((id) => ticketContentKey({ ...params, id }))
    for (const key of keys) pending.add(key)
    void fireMutation(
      registry,
      contentFill({ params, ids: batch }),
      undefined
    ).finally(() => {
      for (const key of keys) pending.delete(key)
      requestFill(
        registry,
        params,
        batch.filter((_, i) => dirty.delete(keys[i]))
      )
    })
  }
}

export const fillTicketContent = (
  registry: AtomRegistry.AtomRegistry,
  params: ProjectParams,
  ids: Iterable<TicketId>
) =>
  requestFill(
    registry,
    params,
    [...new Set(ids)].filter((id) => !inMemory(registry, params, id))
  )

const refreshPreloaded = (
  registry: AtomRegistry.AtomRegistry,
  params: ProjectParams,
  id: TicketId
) => {
  const { preloaded } = stateOf(registry)
  const key = ticketContentKey({ ...params, id })
  const entry = preloaded.get(key)
  if (!entry) return
  const unread = entry.keys.filter((item) =>
    registry.preloadedSerializable.has(item)
  )
  if (unread.length && keptIn(registry, params).has(id)) {
    const { pending, dirty, queued } = stateOf(registry)
    if (pending.has(key)) {
      dirty.add(key)
      return
    }
    const scope = projectScope(params.orgSlug, params.slug)
    const batch = queued.get(scope)
    if (batch) batch.add(id)
    else {
      const ids = new Set([id])
      queued.set(scope, ids)
      queueMicrotask(() => {
        queued.delete(scope)
        requestFill(registry, params, [...ids])
      })
    }
    return
  }
  entry.unregister()
  preloaded.delete(key)
  for (const item of unread) registry.preloadedSerializable.delete(item)
}

export const fillTicketWindow = (
  registry: AtomRegistry.AtomRegistry,
  params: ProjectParams,
  near: ReadonlyArray<TicketId>,
  far: ReadonlyArray<TicketId>
) => {
  const { pending } = stateOf(registry)
  const covered = near.every(
    (id) =>
      pending.has(ticketContentKey({ ...params, id })) ||
      inMemory(registry, params, id)
  )
  if (!covered) fillTicketContent(registry, params, far)
  const kept = keptIn(registry, params)
  for (const id of far) kept.add(id)
  return () => {
    for (const id of far) kept.delete(id)
  }
}

const ROW_FILL_DELAY = 300
const rowFills = new WeakMap<AtomRegistry.AtomRegistry, { last: number }>()

const fillKept = (registry: AtomRegistry.AtomRegistry) => {
  const entry = rowFills.get(registry)
  if (entry === undefined) return
  const wait = entry.last + ROW_FILL_DELAY - performance.now()
  if (wait > 0) {
    window.setTimeout(() => fillKept(registry), wait)
    return
  }
  rowFills.delete(registry)
  for (const { params, ids } of stateOf(registry).kept.values())
    fillTicketContent(registry, params, ids)
}

export const showTicketRow = (
  registry: AtomRegistry.AtomRegistry,
  params: ProjectParams,
  id: TicketId
) => {
  const kept = keptIn(registry, params)
  kept.add(id)
  const existing = rowFills.get(registry)
  if (existing !== undefined) existing.last = performance.now()
  else {
    rowFills.set(registry, { last: performance.now() })
    window.setTimeout(() => fillKept(registry), ROW_FILL_DELAY)
  }
  return () => {
    kept.delete(id)
  }
}
