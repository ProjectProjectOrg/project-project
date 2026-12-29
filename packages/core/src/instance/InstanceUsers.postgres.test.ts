// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import { it } from "@effect/vitest"
import { DbLive, PgLive } from "@pp/db"
import { INSTANCE_USERS_LIMIT } from "@pp/shared"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import pg from "pg"
import { describe, expect } from "vitest"

import * as InstanceAdmins from "./InstanceAdmins"
import * as InstanceUsers from "./InstanceUsers"

const { Client } = pg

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

const withClient = <A>(use: (client: pg.Client) => Promise<A>) =>
  Effect.tryPromise(async () => {
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    try {
      return await use(client)
    } finally {
      await client.end()
    }
  }).pipe(Effect.orDie)

const TestLayer = InstanceUsers.layer.pipe(
  Layer.provide(DbLive.pipe(Layer.provideMerge(PgLive))),
  Layer.provide(
    Layer.succeed(
      InstanceAdmins.InstanceAdmins,
      InstanceAdmins.InstanceAdmins.of({
        isAdmin: ({ email }) => Effect.succeed(email.startsWith("admin-"))
      })
    )
  )
)

const actor = { id: "admin", email: "admin@example.com" }

const seedUsers = (count: number) =>
  Effect.gen(function* () {
    const suffix = randomUUID().slice(0, 8)
    yield* withClient((client) =>
      client.query(
        `insert into "user" (id, name, email, created_at, updated_at)
           select 'instance-' || $1 || '-' || n, 'Instance ' || $1 || ' ' || lpad(n::text, 3, '0'),
                  'instance-' || $1 || '-' || n || '@example.com', now(), now()
           from generate_series(1, $2) as n`,
        [suffix, count]
      )
    )
    yield* Effect.addFinalizer(() =>
      withClient((client) =>
        client.query(`delete from "user" where id like $1`, [
          `instance-${suffix}-%`
        ])
      )
    )
    return suffix
  })

describe.skipIf(!databaseUrl)("InstanceUsers", () => {
  it.layer(TestLayer)((it) => {
    it.effect(
      "describes a user's orgs, sign-in methods and live sessions",
      () =>
        Effect.gen(function* () {
          const suffix = yield* seedUsers(1)
          const id = `instance-${suffix}-1`
          yield* withClient(async (client) => {
            await client.query(
              `insert into organization (id, name, slug, created_at)
                 values ($1, 'Studio', $1, now())`,
              [`instance-org-${suffix}`]
            )
            await client.query(
              `insert into member (id, organization_id, user_id, role, created_at)
                 values ($1, $2, $3, 'owner', now())`,
              [`instance-member-${suffix}`, `instance-org-${suffix}`, id]
            )
            await client.query(
              `insert into account (id, account_id, provider_id, user_id, created_at, updated_at)
                 values ($1, '1', 'github', $2, now(), now())`,
              [`instance-account-${suffix}`, id]
            )
            await client.query(
              `insert into session (id, token, user_id, expires_at, created_at, updated_at)
                 values ($1, $1, $3, now() + interval '1 day', now(), '2026-12-01'),
                        ($2, $2, $3, now() - interval '1 day', now(), '2026-11-01')`,
              [`instance-live-${suffix}`, `instance-expired-${suffix}`, id]
            )
          })
          yield* Effect.addFinalizer(() =>
            withClient((client) =>
              client.query("delete from organization where id = $1", [
                `instance-org-${suffix}`
              ])
            )
          )

          const users = yield* InstanceUsers.InstanceUsers
          const detail = yield* users.get(id)

          expect(detail.orgs).toEqual([
            { slug: `instance-org-${suffix}`, name: "Studio", role: "owner" }
          ])
          expect(detail.signInMethods).toEqual(["github"])
          expect(detail.activeSessions).toBe(1)
          expect(detail.lastActiveAt?.toISOString()).toBe(
            "2026-12-01T00:00:00.000Z"
          )
        })
    )

    it.effect("pages through users matching a search", () =>
      Effect.gen(function* () {
        const suffix = yield* seedUsers(INSTANCE_USERS_LIMIT + 1)
        const users = yield* InstanceUsers.InstanceUsers

        const first = yield* users.list({ q: suffix })
        const second = yield* users.list({
          q: suffix,
          cursor: first.nextCursor ?? undefined
        })

        expect(first.items).toHaveLength(INSTANCE_USERS_LIMIT)
        expect(first.items[0]?.name).toBe(`Instance ${suffix} 001`)
        expect(second.items.map((user) => user.name)).toEqual([
          `Instance ${suffix} 051`
        ])
        expect(second.nextCursor).toBeNull()
      })
    )

    it.effect("changes a user's email and marks it unverified", () =>
      Effect.gen(function* () {
        const suffix = yield* seedUsers(1)
        const id = `instance-${suffix}-1`
        yield* withClient((client) =>
          client.query(
            `update "user" set email_verified = true where id = $1`,
            [id]
          )
        )
        const users = yield* InstanceUsers.InstanceUsers

        const detail = yield* users.changeEmail(
          actor,
          id,
          ` New-${suffix}@Example.com `
        )
        const verified = yield* withClient((client) =>
          client.query<{ email_verified: boolean }>(
            `select email_verified from "user" where id = $1`,
            [id]
          )
        )

        expect(detail.email).toBe(`new-${suffix}@example.com`)
        expect(verified.rows[0]?.email_verified).toBe(false)
      })
    )

    it.effect("refuses to change a server admin's email", () =>
      Effect.gen(function* () {
        const suffix = yield* seedUsers(1)
        const id = `instance-${suffix}-1`
        yield* withClient((client) =>
          client.query(`update "user" set email = $1 where id = $2`, [
            `admin-${suffix}@example.com`,
            id
          ])
        )
        const users = yield* InstanceUsers.InstanceUsers

        const error = yield* Effect.flip(
          users.changeEmail(actor, id, `new-${suffix}@example.com`)
        )

        expect(error._tag).toBe("Forbidden")
      })
    )

    it.effect("refuses an email another account uses, naming it", () =>
      Effect.gen(function* () {
        const suffix = yield* seedUsers(2)
        const users = yield* InstanceUsers.InstanceUsers

        const error = yield* Effect.flip(
          users.changeEmail(
            actor,
            `instance-${suffix}-1`,
            `INSTANCE-${suffix}-2@example.com`
          )
        )

        expect(error).toMatchObject({
          _tag: "EmailTaken",
          name: `Instance ${suffix} 002`
        })
      })
    )

    it.effect("removes a sign-in method and keeps the user's sessions", () =>
      Effect.gen(function* () {
        const suffix = yield* seedUsers(1)
        const id = `instance-${suffix}-1`
        yield* withClient(async (client) => {
          await client.query(
            `insert into account (id, account_id, provider_id, user_id, created_at, updated_at)
               values ($1, $2, 'github', $3, now(), now())`,
            [`instance-account-${suffix}`, `gh-${suffix}`, id]
          )
          await client.query(
            `insert into session (id, token, user_id, expires_at, created_at, updated_at)
               values ($1, $1, $2, now() + interval '1 day', now(), now())`,
            [`instance-live-${suffix}`, id]
          )
        })
        const users = yield* InstanceUsers.InstanceUsers

        const detail = yield* users.removeSignIn(actor, id, "github")
        const again = yield* Effect.flip(
          users.removeSignIn(actor, id, "github")
        )

        expect(detail.signInMethods).toEqual([])
        expect(detail.activeSessions).toBe(1)
        expect(again._tag).toBe("NotFound")
      })
    )

    it.effect("clears the avatar that came from a removed sign-in", () =>
      Effect.gen(function* () {
        const suffix = yield* seedUsers(1)
        const id = `instance-${suffix}-1`
        yield* withClient(async (client) => {
          await client.query(
            `insert into account (id, account_id, provider_id, user_id, created_at, updated_at)
               values ($1, $2, 'github', $3, now(), now())`,
            [`instance-account-${suffix}`, `gh-${suffix}`, id]
          )
          await client.query(
            `update "user" set image = 'https://avatars.example/gh.png' where id = $1`,
            [id]
          )
          await client.query(
            `insert into user_settings (user_id, avatar_source, created_at, updated_at)
               values ($1, 'github', now(), now())`,
            [id]
          )
        })
        const users = yield* InstanceUsers.InstanceUsers

        const detail = yield* users.removeSignIn(actor, id, "github")
        const settings = yield* withClient((client) =>
          client.query<{ avatar_source: string | null }>(
            `select avatar_source from user_settings where user_id = $1`,
            [id]
          )
        )

        expect(detail.image).toBeNull()
        expect(settings.rows[0]?.avatar_source).toBeNull()
      })
    )

    it.effect("disabling ends sessions and app grants until re-enabled", () =>
      Effect.gen(function* () {
        const suffix = yield* seedUsers(1)
        const id = `instance-${suffix}-1`
        const clientId = `instance-client-${suffix}`
        yield* withClient(async (client) => {
          await client.query(
            `insert into session (id, token, user_id, expires_at, created_at, updated_at)
                 values ($1, $1, $2, now() + interval '1 day', now(), now())`,
            [`instance-live-${suffix}`, id]
          )
          await client.query(
            `insert into oauth_client (id, client_id, redirect_uris)
                 values ($1, $1, '{}')`,
            [clientId]
          )
          await client.query(
            `insert into oauth_provider_consent (id, client_id, user_id, scopes, created_at, updated_at)
                 values ($1, $2, $3, '{}', now(), now())`,
            [`instance-consent-${suffix}`, clientId, id]
          )
        })
        yield* Effect.addFinalizer(() =>
          withClient((client) =>
            client.query(`delete from oauth_client where client_id = $1`, [
              clientId
            ])
          )
        )
        const users = yield* InstanceUsers.InstanceUsers

        const disabled = yield* users.setDisabled(actor, id, true)
        const consents = yield* withClient((client) =>
          client.query(
            `select 1 from oauth_provider_consent where user_id = $1`,
            [id]
          )
        )
        const enabled = yield* users.setDisabled(actor, id, false)

        expect(disabled.disabled).toBe(true)
        expect(disabled.activeSessions).toBe(0)
        expect(consents.rowCount).toBe(0)
        expect(enabled.disabled).toBe(false)
      })
    )

    it.effect("refuses to disable a server admin", () =>
      Effect.gen(function* () {
        const suffix = yield* seedUsers(1)
        const id = `instance-${suffix}-1`
        yield* withClient((client) =>
          client.query(`update "user" set email = $1 where id = $2`, [
            `admin-${suffix}@example.com`,
            id
          ])
        )
        const users = yield* InstanceUsers.InstanceUsers

        const error = yield* Effect.flip(users.setDisabled(actor, id, true))

        expect(error._tag).toBe("Forbidden")
      })
    )

    it.effect("fails with NotFound for an unknown user", () =>
      Effect.gen(function* () {
        const users = yield* InstanceUsers.InstanceUsers
        const error = yield* Effect.flip(users.get(`missing-${randomUUID()}`))
        expect(error._tag).toBe("NotFound")
      })
    )
  })
})
