import { RateLimited } from "@pp/shared"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"

import { mapHttpError, type GitHubFailure, type TaggedFailure } from "./errors"
import * as GitHubBudget from "./GitHubBudget"

export const GITHUB_REQUEST_TIMEOUT = Duration.seconds(15)

export type GitHubRequestAttributes = Readonly<{
  tokenSource: "app" | "user" | "installation"
  operation: string
  scopeKey?: string
  installationId?: string
  userId?: string
  repoOwner?: string
  repoName?: string
  page?: number
  first?: number
  branches?: number
  branch?: string
  query?: string | null
  head?: string
  base?: string
  draft?: boolean
  after?: string | null
}>

const MAX_COOLDOWNS = 256

type RawRequestFailure = Readonly<{
  cause: unknown
}>

const cooldownKey = (attributes: GitHubRequestAttributes) =>
  `${attributes.tokenSource}:${
    attributes.scopeKey ??
    attributes.installationId ??
    attributes.userId ??
    attributes.tokenSource
  }`

export class GitHubRequestState extends Context.Service<
  GitHubRequestState,
  Readonly<{
    pausedUntil: (
      key: string,
      nowMillis: number
    ) => Effect.Effect<number | undefined>
    rememberRateLimit: (
      key: string,
      error: GitHubFailure
    ) => Effect.Effect<void>
  }>
>()("@pp/integration-github/request/GitHubRequestState") {}

export const make = () => {
  const cooldowns = new Map<string, number>()

  const pausedUntil = (key: string, nowMillis: number) =>
    Effect.sync(() => {
      const value = cooldowns.get(key)
      if (value !== undefined && value <= nowMillis) {
        cooldowns.delete(key)
        return undefined
      }
      return value
    })
  const rememberRateLimit = (key: string, error: GitHubFailure) =>
    Effect.sync(() => {
      if (!Predicate.isTagged(error, "RateLimited")) return
      const resetAt = error.resetAt
      if (!Number.isFinite(resetAt)) return
      const retryAt = resetAt * 1000
      const previous = cooldowns.get(key)
      if (previous !== undefined && previous >= retryAt) return
      if (cooldowns.size >= MAX_COOLDOWNS && previous === undefined) {
        const first = cooldowns.keys().next().value
        if (first !== undefined) cooldowns.delete(first)
      }
      cooldowns.set(key, retryAt)
    })
  return GitHubRequestState.of({ pausedUntil, rememberRateLimit })
}

export const layer = Layer.sync(GitHubRequestState, make)

const telemetryAttributeKeys = [
  "tokenSource",
  "operation",
  "installationId",
  "repoOwner",
  "repoName",
  "page",
  "first",
  "branches"
] as const

const telemetryAttributes = (attributes: GitHubRequestAttributes) =>
  Object.fromEntries(
    telemetryAttributeKeys.flatMap((key) =>
      key in attributes ? [[key, attributes[key]]] : []
    )
  )

export const GRAPHQL_RATE_LIMIT_FIELD =
  "rateLimit { cost remaining limit resetAt }"

const GraphqlCost = Schema.Struct({
  rateLimit: Schema.Struct({
    cost: Schema.Number,
    remaining: Schema.Number,
    limit: Schema.Number,
    resetAt: Schema.String
  })
})

export type GraphqlCost = typeof GraphqlCost.Type.rateLimit

const decodeGraphqlCost = Schema.decodeUnknownOption(GraphqlCost)

export const graphqlCostOf = (response: Schema.Json) =>
  Option.map(decodeGraphqlCost(response), (decoded) => decoded.rateLimit)

const isRateLimited = Schema.is(RateLimited)

const recordBudget = (
  attributes: GitHubRequestAttributes,
  budget: GitHubBudget.Budget
) =>
  attributes.installationId === undefined
    ? Effect.void
    : Effect.flatMap(
        Effect.serviceOption(GitHubBudget.GitHubBudget),
        Option.match({
          onNone: () => Effect.void,
          onSome: (service) =>
            service.record(attributes.installationId ?? "", budget)
        })
      )

const reportGraphqlCost =
  (attributes: GitHubRequestAttributes) => (response: Schema.Json) =>
    Option.match(graphqlCostOf(response), {
      onNone: () => Effect.void,
      onSome: (cost) =>
        Effect.annotateCurrentSpan({
          "github.rateLimit.cost": cost.cost,
          "github.rateLimit.remaining": cost.remaining,
          "github.rateLimit.limit": cost.limit,
          "github.rateLimit.resetAt": cost.resetAt
        }).pipe(
          Effect.andThen(
            Effect.logInfo("github graphql cost").pipe(
              Effect.annotateLogs({
                cost: cost.cost,
                remaining: cost.remaining,
                limit: cost.limit,
                resetAt: cost.resetAt
              })
            )
          ),
          Effect.andThen(
            recordBudget(attributes, {
              limit: cost.limit,
              remaining: cost.remaining,
              resetAt: DateTime.toDate(DateTime.makeUnsafe(cost.resetAt))
            })
          )
        )
    })

export const githubGraphqlRequest = <
  A extends Schema.Json,
  EOut extends TaggedFailure
>(
  attributes: GitHubRequestAttributes,
  fn: (signal: AbortSignal) => Promise<A>,
  narrowErr: (cause: unknown, now: number) => EOut
) =>
  githubRequest(attributes, fn, narrowErr, reportGraphqlCost(attributes)).pipe(
    Effect.tapError((error) =>
      isRateLimited(error) && Number.isFinite(error.resetAt)
        ? recordBudget(attributes, {
            limit: 0,
            remaining: 0,
            resetAt: DateTime.toDate(DateTime.makeUnsafe(error.resetAt * 1000))
          })
        : Effect.void
    )
  )

export const githubRequest = <A, EOut extends TaggedFailure>(
  attributes: GitHubRequestAttributes,
  fn: (signal: AbortSignal) => Promise<A>,
  narrowErr: (cause: unknown, now: number) => EOut,
  observe: (result: A) => Effect.Effect<void> = () => Effect.void
) => {
  const safeAttributes = telemetryAttributes(attributes)
  const key = cooldownKey(attributes)
  return Effect.gen(function* () {
    const state = yield* GitHubRequestState
    const nowMillis = yield* Clock.currentTimeMillis
    const now = Math.floor(nowMillis / 1000)
    const pausedUntil = yield* state.pausedUntil(key, nowMillis)
    if (pausedUntil !== undefined && pausedUntil > nowMillis) {
      return yield* new RateLimited({
        resetAt: Math.ceil(pausedUntil / 1000)
      })
    }
    const result = yield* Effect.timeoutOption(
      Effect.tryPromise({
        try: fn,
        catch: (cause) => ({ cause }) satisfies RawRequestFailure
      }).pipe(
        Effect.tapError((failure) =>
          state.rememberRateLimit(key, mapHttpError(failure.cause, now))
        ),
        Effect.mapError((failure) => narrowErr(failure.cause, now))
      ),
      GITHUB_REQUEST_TIMEOUT
    )
    if (Option.isSome(result)) {
      yield* observe(result.value)
      return result.value
    }
    const timeoutError = narrowErr(
      new Error(
        `GitHub request timed out after ${Duration.toMillis(GITHUB_REQUEST_TIMEOUT)}ms`
      ),
      now
    )
    return yield* Effect.fail(timeoutError)
  }).pipe(
    Effect.tapError((error) =>
      Effect.logWarning("github request failed").pipe(
        Effect.annotateLogs({ error: error._tag })
      )
    ),
    Effect.withSpan(`GitHub.${attributes.operation}`, {
      attributes: safeAttributes
    }),
    Effect.annotateLogs({ module: "GitHub", ...safeAttributes })
  )
}
