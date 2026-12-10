import { Db } from "@pp/db"
import { UserId, type UserIdentity, type UserSummary } from "@pp/shared"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"

export class Users extends Context.Service<
  Users,
  Readonly<{
    findByEmail: (email: string) => Effect.Effect<UserSummary | null>
    findManyByIds: (
      ids: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlyArray<UserSummary>>
    identitiesByIds: (
      ids: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlyArray<UserIdentity>>
  }>
>()("@pp/server-core/users/Users") {}

const decodeUserId = Schema.decodeSync(UserId)

const summaryColumns = {
  id: true,
  email: true,
  name: true,
  username: true,
  image: true
} as const

const toSummary = (row: Readonly<Omit<UserSummary, "id"> & { id: string }>) =>
  ({
    id: decodeUserId(row.id),
    email: row.email,
    name: row.name,
    username: row.username,
    image: row.image
  }) satisfies UserSummary

const make = Effect.gen(function* () {
  const db = yield* Db

  const findByEmail = Effect.fn("Users.findByEmail")(function* (email: string) {
    const row = yield* db.query.user
      .findFirst({
        columns: summaryColumns,
        where: {
          RAW: (table, _operators) =>
            _operators.eq(table.email, email.toLowerCase())
        }
      })
      .pipe(Effect.orDie)
    return row === undefined ? null : toSummary(row)
  })

  const findManyByIds = Effect.fn("Users.findManyByIds")(function* (
    ids: ReadonlyArray<string>
  ) {
    if (ids.length === 0) return []
    const rows = yield* db.query.user
      .findMany({
        columns: summaryColumns,
        where: {
          RAW: (table, _operators) => _operators.inArray(table.id, [...ids])
        }
      })
      .pipe(Effect.orDie)
    return rows.map(toSummary)
  })

  const identitiesByIds = Effect.fn("Users.identitiesByIds")(function* (
    ids: ReadonlyArray<string>
  ) {
    if (ids.length === 0) return []
    const rows = yield* db.query.user
      .findMany({
        columns: { ...summaryColumns, createdAt: true },
        where: {
          RAW: (table, _operators) => _operators.inArray(table.id, [...ids])
        }
      })
      .pipe(Effect.orDie)
    return rows.map(
      (row) =>
        Object.assign(toSummary(row), {
          createdAt: row.createdAt
        }) satisfies UserIdentity
    )
  })

  return Users.of({ findByEmail, findManyByIds, identitiesByIds })
})

export const layer = Layer.effect(Users, make)
