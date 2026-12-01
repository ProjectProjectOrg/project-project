import type { AnyRouter } from "@tanstack/react-router"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import {
  isAtomRegistry,
  type AtomRegistry
} from "effect/reactivity/AtomRegistry"

const QUERY = /^AtomHttpApi:(?!mutation:)([^:]+):([^:]+):(.*)$/s

const marks = new WeakMap<AtomRegistry, () => void>()
const wrapped = new WeakSet<object>()

const queryKeys = (registry: AtomRegistry) =>
  [...registry.getNodes().keys()].filter(
    (key): key is string => Predicate.isString(key) && QUERY.test(key)
  )

const empty = (registry: AtomRegistry, key: string) =>
  Option.exists(
    registry.getNodes().get(key)?.valueOption() ?? Option.none(),
    (value) => AsyncResult.isAsyncResult(value) && AsyncResult.isInitial(value)
  )

const markAfterLoaders = (router: AnyRouter) => {
  for (const route of Object.values(router.routesById)) {
    const loader = route.options.loader
    if (!Predicate.isFunction(loader) || wrapped.has(route)) continue
    wrapped.add(route)
    route.options.loader = (ctx: Parameters<typeof loader>[0]) => {
      const result: unknown = loader(ctx)
      const registry =
        Predicate.hasProperty(ctx, "context") &&
        Predicate.hasProperty(ctx.context, "registry")
          ? ctx.context.registry
          : undefined
      const mark = isAtomRegistry(registry) ? marks.get(registry) : undefined
      mark?.()
      if (Predicate.isPromise(result))
        void result.then(
          () => mark?.(),
          () => mark?.()
        )
      return result
    }
  }
}

// Dev only: warns when a page's render starts a request that no loader
// started, so the request waits for the render instead of running beside it.
export function watchWaterfalls(router: AnyRouter, registry: AtomRegistry) {
  let known = new Set(queryKeys(registry))
  const warned = new Set<string>()
  marks.set(registry, () => {
    for (const key of queryKeys(registry)) known.add(key)
  })
  markAfterLoaders(router)

  router.subscribe("onBeforeLoad", () => {
    known = new Set(queryKeys(registry))
  })
  router.subscribe("onRendered", () => {
    const route = router.state.matches.at(-1)?.routeId ?? "?"
    for (const key of queryKeys(registry)) {
      if (known.has(key) || !empty(registry, key)) continue
      const [, group, endpoint, request] = QUERY.exec(key) ?? []
      const id = `${route} ${group}.${endpoint}`
      if (warned.has(id)) continue
      warned.add(id)
      Effect.runSync(
        Effect.logWarning(
          `[waterfall] ${route} rendered before ${group}.${endpoint} started. Start it in the route loader.`,
          request
        )
      )
    }
    known = new Set(queryKeys(registry))
  })
}
