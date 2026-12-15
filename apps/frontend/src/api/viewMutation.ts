import type * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import * as Registry from "effect/reactivity/AtomRegistry"
import type * as Reactivity from "effect/reactivity/Reactivity"
import * as Semaphore from "effect/Semaphore"

import { Api } from "./Api"
import type { ReactivityKey } from "./keys"
import { invalidateBesideView } from "./query"

export type OptimisticView<V, E = unknown> = Atom.Writable<
  AsyncResult.AsyncResult<V, E>,
  Atom.Atom<AsyncResult.AsyncResult<AsyncResult.AsyncResult<V, E>, unknown>>
>

export type ApiClient = Context.Service.Shape<typeof Api>

type CallContext = Api | Reactivity.Reactivity

export type ViewMutation<V, Input, A, E> = Readonly<{
  name: string
  predict: (value: V, input: Input) => V
  call: (
    client: ApiClient,
    input: Input,
    get: Atom.FnContext,
    updateView: (update: (value: V) => V) => void
  ) => Effect.Effect<A, E, CallContext>
  confirm: (value: V, confirmed: A, input: Input) => V
  publish?: (confirmed: A, input: Input) => ReadonlyArray<ReactivityKey>
}>

export const ECHO_WINDOW_MS = 2000

const published = new WeakMap<
  Registry.AtomRegistry,
  Map<ReactivityKey, number>
>()

const recentlyPublished = (registry: Registry.AtomRegistry, now: number) => {
  const recent = published.get(registry) ?? new Map<ReactivityKey, number>()
  published.set(registry, recent)
  for (const [key, expiry] of recent) {
    if (expiry <= now) recent.delete(key)
  }
  return recent
}

export const withoutEchoes = (
  registry: Registry.AtomRegistry,
  keys: ReadonlyArray<ReactivityKey>
) => {
  const recent = recentlyPublished(
    registry,
    DateTime.toEpochMillis(DateTime.nowUnsafe())
  )
  return keys.filter((key) => !recent.delete(key))
}

const publish = (
  registry: Registry.AtomRegistry,
  view: Atom.Atom<unknown>,
  keys: ReadonlyArray<ReactivityKey> | undefined
) => {
  if (keys === undefined || keys.length === 0) return Effect.void
  const now = DateTime.toEpochMillis(DateTime.nowUnsafe())
  const recent = recentlyPublished(registry, now)
  for (const key of new Set(keys)) recent.set(key, now + ECHO_WINDOW_MS)
  return invalidateBesideView(registry, view, keys)
}

export const viewMutation = <V, VE, Input, A, E>(
  view: OptimisticView<V, VE>,
  mutation: ViewMutation<V, Input, A, E>
) =>
  Atom.optimisticFn(view, {
    reducer: (current, input: Input) =>
      AsyncResult.map(current, (value) => mutation.predict(value, input)),
    fn: (set) =>
      Api.runtime.fn(
        Effect.fn(mutation.name)(function* (input: Input, get) {
          let superseded = false
          get.addFinalizer(() => {
            superseded = true
          })
          const updateView = (update: (value: V) => V) => {
            if (!superseded) set(AsyncResult.map(get(view), update))
          }
          const confirmed = yield* Api.use((client) =>
            mutation.call(client, input, get, updateView)
          )
          if (superseded) {
            get.registry.refresh(view)
          } else {
            updateView((value) => mutation.confirm(value, confirmed, input))
          }
          yield* publish(
            get.registry,
            view,
            mutation.publish?.(confirmed, input)
          )
          return confirmed
        }, Effect.uninterruptible)
      )
  })

export type CoalescingMutation<V, Patch, A, E> = Readonly<{
  name: string
  idleTTL: Duration.Input
  merge?: (pending: NoInfer<Patch>, next: NoInfer<Patch>) => NoInfer<Patch>
  predict: (value: V, patch: Patch) => V
  call: (
    client: ApiClient,
    payload: Patch,
    get: Atom.FnContext,
    previous: A | undefined
  ) => Effect.Effect<A, E, CallContext>
  confirm: (value: V, confirmed: A, payload: Patch) => V
  publish?: (confirmed: A, payload: Patch) => ReadonlyArray<ReactivityKey>
}>

const EMPTY_FAILED_MUTATIONS: ReadonlySet<Atom.Atom<unknown>> = new Set()

type FailureTracker = Readonly<{
  failed: Set<Atom.Atom<unknown>>
  snapshot: ReadonlySet<Atom.Atom<unknown>>
  listeners: Set<() => void>
}>

const failureTrackers = new WeakMap<Registry.AtomRegistry, FailureTracker>()

const failureTrackerOf = (registry: Registry.AtomRegistry) => {
  let tracker = failureTrackers.get(registry)
  if (tracker === undefined) {
    tracker = {
      failed: new Set(),
      snapshot: EMPTY_FAILED_MUTATIONS,
      listeners: new Set()
    }
    failureTrackers.set(registry, tracker)
  }
  return tracker
}

const setCoalescingFailure = (
  registry: Registry.AtomRegistry,
  atom: Atom.Atom<unknown>,
  failed: boolean
) => {
  const tracker = failureTrackerOf(registry)
  const had = tracker.failed.has(atom)
  if (had === failed) return
  if (failed) tracker.failed.add(atom)
  else tracker.failed.delete(atom)
  const next: ReadonlySet<Atom.Atom<unknown>> =
    tracker.failed.size === 0 ? EMPTY_FAILED_MUTATIONS : new Set(tracker.failed)
  failureTrackers.set(registry, {
    failed: tracker.failed,
    snapshot: next,
    listeners: tracker.listeners
  })
  for (const listener of tracker.listeners) listener()
}

export const subscribeCoalescingFailures = (
  registry: Registry.AtomRegistry,
  listener: () => void
) => {
  const tracker = failureTrackerOf(registry)
  tracker.listeners.add(listener)
  return () => {
    tracker.listeners.delete(listener)
  }
}

export const getCoalescingFailures = (registry: Registry.AtomRegistry) =>
  failureTrackers.get(registry)?.snapshot ?? EMPTY_FAILED_MUTATIONS

export const coalescingMutation = <V, VE, Patch extends object, A, E>(
  view: OptimisticView<V, VE>,
  mutation: CoalescingMutation<V, Patch, A, E>
) => {
  const pending = Atom.make<
    Readonly<{ token: object; patch: Patch | undefined }>
  >({
    token: {},
    patch: undefined
  }).pipe(Atom.setIdleTTL(mutation.idleTTL))
  const gate = Atom.make((get) => {
    let active = true
    let previous: A | undefined
    get.addFinalizer(() => {
      active = false
    })
    return {
      semaphore: Semaphore.makeUnsafe(1),
      isActive: () => active,
      previous: () => previous,
      remember: (confirmed: A) => {
        previous = confirmed
      },
      registry: get.registry
    }
  }).pipe(Atom.setIdleTTL(mutation.idleTTL))
  const result = Atom.optimisticFn(view, {
    reducer: (current, patch: Patch) =>
      AsyncResult.map(current, (value) => mutation.predict(value, patch)),
    fn: (set) =>
      Api.runtime.fn(
        Effect.fn(mutation.name)(function* (patch: Patch, get) {
          const previous = get(pending).patch
          const payload =
            previous === undefined
              ? patch
              : mutation.merge
                ? mutation.merge(previous, patch)
                : { ...previous, ...patch }
          const token = {}
          get.registry.set(pending, { token, patch: payload })
          const queue = get(gate)
          return yield* queue.semaphore.withPermit(
            Effect.uninterruptible(
              Effect.gen(function* () {
                if (
                  !queue.isActive() ||
                  get.registry.get(pending).token !== token
                )
                  return yield* Effect.interrupt
                get.registry.set(pending, { token, patch: undefined })
                const confirmed = yield* Api.use((client) =>
                  mutation.call(client, payload, get, queue.previous())
                )
                queue.remember(confirmed)
                if (!queue.isActive()) return confirmed
                if (get.registry.get(pending).token === token) {
                  set(
                    AsyncResult.map(get(view), (value) =>
                      mutation.confirm(value, confirmed, payload)
                    )
                  )
                } else {
                  get.registry.refresh(view)
                }
                yield* publish(
                  get.registry,
                  view,
                  mutation.publish?.(confirmed, payload)
                )
                return confirmed
              })
            )
          )
        })
      )
  })
  const writable = Atom.writable(
    (get) => get(result),
    (ctx, input: Patch | Atom.Reset | Atom.Interrupt) => {
      const registry = ctx.get(gate).registry
      setCoalescingFailure(registry, writable, false)
      const unmountView = registry.mount(view)
      const unmountPending = registry.mount(pending)
      const unmountGate = registry.mount(gate)
      void fireMutation(registry, result, input)
        .then((res) => {
          setCoalescingFailure(registry, writable, AsyncResult.isFailure(res))
        })
        .finally(() => {
          unmountView()
          unmountPending()
          unmountGate()
        })
    }
  )
  return writable
}

export const replaceWith = <V>(_current: V, confirmed: V) => confirmed

export const keepPredicted = <V>(current: V) => current

export const fireMutation = <A, E, I>(
  registry: Registry.AtomRegistry,
  atom: Atom.Writable<AsyncResult.AsyncResult<A, E>, I>,
  input: I
) => {
  const unmount = registry.mount(atom)
  registry.set(atom, input)
  return Effect.runPromiseExit(
    Registry.getResult(registry, atom, { suspendOnWaiting: true })
  )
    .then(() => registry.get(atom))
    .finally(unmount)
}
