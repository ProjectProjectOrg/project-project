// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import { it } from "@effect/vitest"
import { DbLive, PgLive } from "@pp/db"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Client } from "pg"
import { describe, expect } from "vitest"

import * as InstanceAdmins from "./InstanceAdmins"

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

const email = `admin-${randomUUID().slice(0, 8)}@example.com`

const TestLayer = InstanceAdmins.layer.pipe(
  Layer.provide(
    ConfigProvider.layer(ConfigProvider.fromUnknown({ INSTANCE_ADMINS: email }))
  ),
  Layer.provide(DbLive.pipe(Layer.provideMerge(PgLive)))
)

const query = (sql: string, values: ReadonlyArray<unknown>) =>
  Effect.tryPromise(async () => {
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    try {
      await client.query(sql, [...values])
    } finally {
      await client.end()
    }
  }).pipe(Effect.orDie)

describe.skipIf(!databaseUrl)("InstanceAdmins", () => {
  it.layer(TestLayer)((it) => {
    it.effect("only treats a listed address as admin once it's verified", () =>
      Effect.gen(function* () {
        const id = `instance-admin-${randomUUID()}`
        yield* query(
          `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values ($1, 'Admin', $2, false, now(), now())`,
          [id, email]
        )
        yield* Effect.addFinalizer(() =>
          query(`delete from "user" where id = $1`, [id])
        )
        const admins = yield* InstanceAdmins.InstanceAdmins

        const unverified = yield* admins.isAdmin({ id, email })
        yield* query(`update "user" set email_verified = true where id = $1`, [
          id
        ])
        const verified = yield* admins.isAdmin({ id, email })

        expect([unverified, verified]).toEqual([false, true])
      })
    )
  })
})
