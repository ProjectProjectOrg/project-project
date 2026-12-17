// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import { DbLive, PgLive } from "@pp/db"
import * as Deferred from "effect/Deferred"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import { HttpClient, HttpClientResponse } from "effect/http"
import * as Layer from "effect/Layer"
import * as TestClock from "effect/testing/TestClock"
import { Client } from "pg"
import { describe, expect } from "vitest"

import { testHost } from "../test/host"
import { T3CodeConnections, layer } from "./Connections"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL
if (databaseUrl) {
  const url = new URL(databaseUrl)
  if (
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !url.pathname.startsWith("/projectproject_effect_v4_")
  ) {
    throw new Error("Test requires an isolated local database")
  }
  process.env.DATABASE_URL = databaseUrl
}

const withClient = <A>(use: (client: Client) => Promise<A>) =>
  Effect.tryPromise(async () => {
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    try {
      return await use(client)
    } finally {
      await client.end()
    }
  }).pipe(Effect.orDie)

const seed = Effect.gen(function* () {
  const userId = `t3-member-${randomUUID().slice(0, 8)}`
  yield* withClient(async (client) => {
    await client.query(
      `insert into "user" (id, name, email, created_at, updated_at)
         values ($1, $1, $2, now(), now())`,
      [userId, `${userId}@example.com`]
    )
    await client.query(
      `insert into user_t3code_integration
           (user_id, mcp_url, issuer, client_id, encrypted_access_token,
            access_token_nonce, access_token_tag, scopes, expires_at, environment_id)
         values ($1, 'https://t3.example/mcp', 'https://t3.example', 'client',
                 'old-token', 'n', 't', '[]', '2099-01-01', 'env-1')`,
      [userId]
    )
  })
  yield* Effect.addFinalizer(() =>
    withClient((client) =>
      client.query(`delete from "user" where id = $1`, [userId])
    )
  )
  return userId
})

const check = (userId: string, http: HttpClient.HttpClient) =>
  Effect.flatMap(T3CodeConnections, (connections) =>
    connections.checkProfile(userId)
  ).pipe(
    Effect.provide(
      layer.pipe(
        Layer.provide(
          Layer.mergeAll(testHost(), Layer.succeed(HttpClient.HttpClient, http))
        ),
        Layer.provide(DbLive.pipe(Layer.provideMerge(PgLive))),
        Layer.provide(Layer.merge(BunServices.layer, BunCrypto.layer))
      )
    )
  )

describe.skipIf(!databaseUrl)("T3 Code connection check", () => {
  it.effect("records a machine that never answers as unreachable", () =>
    Effect.gen(function* () {
      const userId = yield* seed
      const asked = yield* Deferred.make<void>()
      const fiber = yield* check(
        userId,
        HttpClient.make(() =>
          Deferred.succeed(asked, undefined).pipe(Effect.andThen(Effect.never))
        )
      ).pipe(Effect.forkChild)
      yield* Deferred.await(asked)
      yield* TestClock.adjust(Duration.seconds(15))
      const profile = yield* Fiber.join(fiber)
      expect(profile).toMatchObject({
        status: "active",
        lastCheckError: "unreachable"
      })
    })
  )

  it.live("discards the result for a connection replaced mid-check", () =>
    Effect.gen(function* () {
      const userId = yield* seed
      const profile = yield* check(
        userId,
        HttpClient.make((request) =>
          withClient((client) =>
            client.query(
              `update user_t3code_integration
                  set encrypted_access_token = 'new-token'
                where user_id = $1`,
              [userId]
            )
          ).pipe(
            Effect.as(
              HttpClientResponse.fromWeb(
                request,
                new Response("", { status: 401 })
              )
            )
          )
        )
      )
      expect(profile).toMatchObject({
        status: "active",
        lastCheckError: null
      })
    })
  )
})
