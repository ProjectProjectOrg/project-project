import { PgClient } from "@effect/sql-pg"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Latch from "effect/Latch"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Queue from "effect/Queue"
import * as Schedule from "effect/Schedule"

export type MetaCacheDomain = "access" | "github" | "statuses"

const CHANNEL = "meta_cache"
const MAX_ENTRIES_PER_DOMAIN = 4_096

const DOMAINS: ReadonlyArray<MetaCacheDomain> = ["access", "github", "statuses"]

export class MetadataCache extends Context.Service<
  MetadataCache,
  Readonly<{
    get: <A>(domain: MetaCacheDomain, key: string) => Option.Option<A>
    epoch: (domain: MetaCacheDomain) => number
    set: <A>(
      domain: MetaCacheDomain,
      key: string,
      value: A,
      sinceEpoch: number
    ) => void
    getOrLoad: <A, E, R>(
      domain: MetaCacheDomain,
      key: string,
      load: Effect.Effect<A, E, R>
    ) => Effect.Effect<A, E, R>
    invalidate: (domain: MetaCacheDomain) => Effect.Effect<void>
    invalidateAll: Effect.Effect<void>
    ready: Effect.Effect<void>
  }>
>()("@pp/server-core/cache/MetadataCache") {
  static readonly noop = Layer.succeed(MetadataCache, {
    get: () => Option.none(),
    epoch: () => 0,
    set: () => undefined,
    getOrLoad: (_domain, _key, load) => load,
    invalidate: () => Effect.void,
    invalidateAll: Effect.void,
    ready: Effect.void
  })

  static readonly layer = Layer.effect(
    MetadataCache,
    Effect.gen(function* () {
      const pg = yield* PgClient.PgClient
      const readyLatch = yield* Latch.make(false)
      const epochs = new Map<MetaCacheDomain, number>(
        DOMAINS.map((domain) => [domain, 0])
      )
      const stores = new Map<MetaCacheDomain, Map<string, unknown>>(
        DOMAINS.map((domain) => [domain, new Map()])
      )
      let listening = false

      const storeOf = (domain: MetaCacheDomain) => stores.get(domain)!

      const clearDomain = (domain: MetaCacheDomain) => {
        epochs.set(domain, (epochs.get(domain) ?? 0) + 1)
        storeOf(domain).clear()
      }

      const clearAll = () => {
        for (const domain of DOMAINS) clearDomain(domain)
      }

      const handlePayload = (payload: string) => {
        if (
          payload === "access" ||
          payload === "github" ||
          payload === "statuses"
        ) {
          clearDomain(payload)
        } else {
          clearAll()
        }
      }

      const get = <A>(domain: MetaCacheDomain, key: string) => {
        if (!listening) return Option.none<A>()
        const entries = storeOf(domain)
        if (!entries.has(key)) return Option.none<A>()
        return Option.some(entries.get(key) as A)
      }

      const epoch = (domain: MetaCacheDomain) => epochs.get(domain) ?? 0

      const set = <A>(
        domain: MetaCacheDomain,
        key: string,
        value: A,
        sinceEpoch: number
      ) => {
        if (!listening) return
        if (epoch(domain) !== sinceEpoch) return
        const entries = storeOf(domain)
        if (entries.size >= MAX_ENTRIES_PER_DOMAIN && !entries.has(key)) {
          const oldest = entries.keys().next()
          if (!oldest.done) entries.delete(oldest.value)
        }
        entries.set(key, value)
      }

      const getOrLoad = <A, E, R>(
        domain: MetaCacheDomain,
        key: string,
        load: Effect.Effect<A, E, R>
      ) =>
        Effect.suspend(() => {
          const cached = get<A>(domain, key)
          if (Option.isSome(cached)) return Effect.succeed(cached.value)
          const since = epoch(domain)
          return load.pipe(
            Effect.tap((value) =>
              Effect.sync(() => {
                set(domain, key, value, since)
              })
            )
          )
        })

      const listen = Effect.gen(function* () {
        const notifications = yield* pg.listen(CHANNEL)
        clearAll()
        listening = true
        readyLatch.openUnsafe()
        return yield* Effect.forever(
          Effect.flatMap(Queue.take(notifications), ({ payload }) =>
            Effect.sync(() => {
              handlePayload(payload)
            })
          )
        )
      }).pipe(
        Effect.scoped,
        Effect.tapError((error) =>
          Effect.sync(() => {
            listening = false
            readyLatch.closeUnsafe()
            clearAll()
          }).pipe(
            Effect.andThen(
              Effect.logWarning(
                "Metadata cache notification listener disconnected",
                error
              )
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

      return MetadataCache.of({
        get,
        epoch,
        set,
        getOrLoad,
        invalidate: (domain) =>
          Effect.sync(() => {
            clearDomain(domain)
          }),
        invalidateAll: Effect.sync(clearAll),
        ready: readyLatch.await
      })
    })
  )
}
