import * as Cause from "effect/Cause"
import * as DateTime from "effect/DateTime"
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as HttpClientError from "effect/http/HttpClientError"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import type * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Reactivity from "effect/reactivity/Reactivity"
import * as Result from "effect/Result"
import type * as Schema from "effect/Schema"

import { Api } from "./Api"

export const streamedKeys = Atom.make<ReadonlySet<unknown>>(new Set())

const focusUnlessStreamed = (keys: ReadonlyArray<unknown>) =>
  Atom.readable((get) => {
    const focus = get(Atom.windowFocusSignal)
    const streamed = get.once(streamedKeys)
    return keys.some((key) => streamed.has(key))
      ? Option.getOrElse(get.self<number>(), () => focus)
      : focus
  })

const revalidate = (keys: ReadonlyArray<unknown>) =>
  Atom.swr({
    staleTime: "30 seconds",
    revalidateOnMount: true,
    revalidateOnFocus: true,
    focusSignal: focusUnlessStreamed(keys)
  })

const unreachable = <E>(cause: Cause.Cause<E>) => {
  if (Cause.hasFails(cause)) return false
  const die = Cause.findDie(cause)
  return (
    Result.isSuccess(die) &&
    HttpClientError.isHttpClientError(die.success.defect) &&
    Predicate.isTagged(die.success.defect.reason, "TransportError")
  )
}

const keepLoadedWhenUnreachable = <A, E>(
  result: AsyncResult.AsyncResult<A, E>
) =>
  AsyncResult.isFailure(result) && unreachable(result.cause)
    ? Option.getOrElse(result.previousSuccess, () => result)
    : result

type ReactivityKeys = Parameters<Reactivity.Reactivity["registerUnsafe"]>[0]

type QueryOptions = Readonly<{
  reactivityKeys?: ReactivityKeys
  timeToLive?: Duration.Input
  serializationKey?: string
  responseMode?: string
}>

type SerializableEntry = Atom.Serializable<
  typeof Schema.Unknown
>[typeof Atom.SerializableTypeId]
type EndpointCodec = Pick<SerializableEntry, "encode" | "decode">

const reactivityKeysOf = ({ reactivityKeys }: QueryOptions) => {
  const keys: ReadonlyArray<unknown> = Array.isArray(reactivityKeys)
    ? reactivityKeys
    : []
  return keys
}

const reactivity = Api.runtime.atom(Effect.service(Reactivity.Reactivity))

const observed: (node: AtomRegistry.Node<unknown>) => boolean = (node) => {
  if (node.listeners.size > 0) return true
  for (const child of node.children) if (observed(child)) return true
  return false
}

const STALE = 0

const refreshedOnSettle = new WeakMap<
  AtomRegistry.AtomRegistry,
  ReadonlySet<Atom.Atom<unknown>>
>()

const refreshTargets = (atom: Atom.Atom<unknown>) => {
  const targets = new Set<Atom.Atom<unknown>>()
  const visit = <A>(each: Atom.Atom<A>) => {
    if (each.refresh === undefined) targets.add(each)
    else each.refresh(visit)
  }
  visit(atom)
  return targets
}

export const invalidateBesideView = (
  registry: AtomRegistry.AtomRegistry,
  view: Atom.Atom<unknown>,
  keys: ReactivityKeys
) =>
  Effect.suspend(() => {
    if (!registry.getNodes().has(view)) return Reactivity.invalidate(keys)
    refreshedOnSettle.set(registry, refreshTargets(view))
    return Reactivity.invalidate(keys).pipe(
      Effect.ensuring(Effect.sync(() => refreshedOnSettle.delete(registry)))
    )
  })

const retain = <A, E>(
  source: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
  keys: ReactivityKeys | undefined,
  timeToLive: Duration.Input
) => {
  const retained: Atom.Atom<AsyncResult.AsyncResult<A, E>> = Atom.transform(
    source,
    (get) => {
      if (keys !== undefined)
        get.addFinalizer(
          AsyncResult.getOrThrow(get(reactivity)).registerUnsafe(keys, () => {
            const current = get.once(retained)
            const node = get.registry.getNodes().get(retained)
            if (
              node !== undefined &&
              !observed(node) &&
              AsyncResult.isSuccess(current) &&
              !current.waiting
            )
              get.setSelf(
                AsyncResult.success(current.value, { timestamp: STALE })
              )
            else if (!refreshedOnSettle.get(get.registry)?.has(source))
              get.refresh(source)
          })
        )
      get.subscribe(source, (value) => get.setSelf(value))
      return get.once(source)
    }
  ).pipe(Atom.setIdleTTL(timeToLive))
  return retained
}

const sources = new WeakMap<object, Atom.Atom<unknown>>()
const retainedSources = new WeakMap<object, Atom.Atom<unknown>>()
const endpointCodecs = new Map<string, EndpointCodec>()

export const querySerializationKey = (
  group: string,
  endpoint: string,
  serializationKey: string
) => `AtomHttpApi:${group}:${endpoint}:${serializationKey}`

const build = Atom.family((args: Parameters<typeof Api.query>) => {
  const [group, endpoint, request] = args
  const options: QueryOptions = request
  const serializationKey = Object.hasOwn(options, "serializationKey")
    ? options.serializationKey
    : JSON.stringify(options)
  const responseMode = options.responseMode ?? "decoded-only"
  const endpointName = String(endpoint)
  const endpointKey = `${group}:${endpointName}`
  const cachedCodec =
    serializationKey !== undefined && responseMode === "decoded-only"
      ? endpointCodecs.get(endpointKey)
      : undefined
  const rawSource = Api.query(
    group,
    endpoint,
    Object.assign({}, request, {
      reactivityKeys: undefined,
      timeToLive: undefined,
      serializationKey: cachedCodec !== undefined ? undefined : serializationKey
    })
  )
  const codec =
    cachedCodec ??
    (serializationKey !== undefined &&
    responseMode === "decoded-only" &&
    Atom.isSerializable(rawSource)
      ? rawSource[Atom.SerializableTypeId]
      : undefined)
  if (cachedCodec === undefined && codec !== undefined)
    endpointCodecs.set(endpointKey, {
      encode: codec.encode,
      decode: codec.decode
    })
  const source =
    codec !== undefined && serializationKey !== undefined
      ? Object.assign(Object.create(Object.getPrototypeOf(rawSource)), {
          ...rawSource,
          [Atom.SerializableTypeId]: {
            key: querySerializationKey(group, endpointName, serializationKey),
            encode: codec.encode,
            decode: codec.decode,
            skipInitialRun: true
          } satisfies SerializableEntry
        })
      : rawSource
  const retained = retain(
    source,
    options.reactivityKeys,
    options.timeToLive ?? "30 minutes"
  )
  const wrapped = revalidate(reactivityKeysOf(options))(retained).pipe(
    Atom.map(keepLoadedWhenUnreachable)
  )
  sources.set(wrapped, source)
  retainedSources.set(retained, source)
  return wrapped
})

const queryOfAnyEndpoint = (...args: Parameters<typeof Api.query>) =>
  build(args)

// oxlint-disable-next-line anti-slop/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- the family is keyed by the arguments of any endpoint, so its atoms lose the types Api.query infers for one
export const query = queryOfAnyEndpoint as unknown as typeof Api.query

export const querySourceOf = (atom: Atom.Atom<unknown>) =>
  retainedSources.get(atom)

const preloadTimestamp = (options?: Readonly<{ fresh?: boolean }>) =>
  options?.fresh ? DateTime.toEpochMillis(DateTime.nowUnsafe()) : STALE

export const preloadQuery = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
  value: A,
  options?: Readonly<{ fresh?: boolean }>
) => {
  const source = sources.get(atom)
  if (source === undefined || !Atom.isSerializable(source)) return null
  const { key, encode } = source[Atom.SerializableTypeId]
  if (registry.getNodes().has(key)) return null
  registry.setSerializable(
    key,
    encode(
      AsyncResult.success(value, {
        timestamp: preloadTimestamp(options)
      })
    )
  )
  return key
}

export const preloadQueryByKey = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  group: string,
  endpoint: string,
  serializationKey: string,
  value: A,
  fallbackAtom: () => Atom.Atom<AsyncResult.AsyncResult<A, E>>,
  options?: Readonly<{ fresh?: boolean }>
) => {
  const key = querySerializationKey(group, endpoint, serializationKey)
  if (registry.getNodes().has(key)) return null
  const cached = endpointCodecs.get(`${group}:${endpoint}`)
  if (cached !== undefined) {
    registry.setSerializable(
      key,
      cached.encode(
        AsyncResult.success(value, {
          timestamp: preloadTimestamp(options)
        })
      )
    )
    return key
  }
  return preloadQuery(registry, fallbackAtom(), value, options)
}
