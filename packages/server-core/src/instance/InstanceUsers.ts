import { Db } from "@pp/db"
import {
  account,
  member,
  oauthAccessToken,
  oauthConsent,
  oauthRefreshToken,
  organization,
  session,
  user,
  userSettings
} from "@pp/db/schema"
import {
  AvatarSource,
  EmailTaken,
  encodeCursor,
  Forbidden,
  INSTANCE_USERS_LIMIT,
  InstanceUser,
  InstanceUserDetail,
  type InstanceUsersQuery,
  NotFound,
  tryDecodeCursor
} from "@pp/shared"
import {
  and,
  asc,
  count,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  max,
  ne,
  or,
  sql
} from "drizzle-orm"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"

import * as InstanceAdmins from "./InstanceAdmins"

const decodeUser = Schema.decodeUnknownEffect(Schema.toType(InstanceUser))
const decodeDetail = Schema.decodeUnknownEffect(
  Schema.toType(InstanceUserDetail)
)

const isAvatarSource = Schema.is(AvatarSource)

const sortKey = sql<string>`lower(${user.name})`

export type Actor = Readonly<{ id: string; email: string }>

export class InstanceUsers extends Context.Service<
  InstanceUsers,
  Readonly<{
    list: (query: InstanceUsersQuery) => Effect.Effect<
      Readonly<{
        items: ReadonlyArray<InstanceUser>
        nextCursor: string | null
      }>
    >
    get: (userId: string) => Effect.Effect<InstanceUserDetail, NotFound>
    changeEmail: (
      actor: Actor,
      userId: string,
      email: string
    ) => Effect.Effect<InstanceUserDetail, NotFound | EmailTaken | Forbidden>
    removeSignIn: (
      actor: Actor,
      userId: string,
      providerId: string
    ) => Effect.Effect<InstanceUserDetail, NotFound>
    signOut: (
      actor: Actor,
      userId: string
    ) => Effect.Effect<InstanceUserDetail, NotFound>
    setDisabled: (
      actor: Actor,
      userId: string,
      disabled: boolean
    ) => Effect.Effect<InstanceUserDetail, NotFound | Forbidden>
  }>
>()("@pp/server-core/instance/InstanceUsers") {}

const make = Effect.gen(function* () {
  const db = yield* Db
  const admins = yield* InstanceAdmins.InstanceAdmins

  const describe = Effect.fn("InstanceUsers.describe")(function* (
    rows: ReadonlyArray<
      Readonly<{
        id: string
        name: string
        email: string
        image: string | null
        createdAt: Date
        disabled: boolean
        sort: string
      }>
    >
  ) {
    const ids = rows.map((row) => row.id)
    if (ids.length === 0) return []
    const [orgs, accounts, activity] = yield* Effect.all(
      [
        db
          .select({
            userId: member.userId,
            slug: organization.slug,
            name: organization.name,
            role: member.role
          })
          .from(member)
          .innerJoin(organization, eq(organization.id, member.organizationId))
          .where(
            and(inArray(member.userId, ids), isNull(organization.deletedAt))
          )
          .orderBy(asc(organization.name)),
        db
          .selectDistinct({
            userId: account.userId,
            providerId: account.providerId
          })
          .from(account)
          .where(inArray(account.userId, ids))
          .orderBy(asc(account.providerId)),
        db
          .select({
            userId: session.userId,
            lastActiveAt: max(session.updatedAt)
          })
          .from(session)
          .where(inArray(session.userId, ids))
          .groupBy(session.userId)
      ],
      { concurrency: 3 }
    ).pipe(Effect.orDie)
    return yield* Effect.forEach(rows, (row) =>
      decodeUser({
        id: row.id,
        name: row.name,
        email: row.email,
        image: row.image,
        createdAt: row.createdAt,
        disabled: row.disabled,
        lastActiveAt:
          activity.find((entry) => entry.userId === row.id)?.lastActiveAt ??
          null,
        orgs: orgs
          .filter((org) => org.userId === row.id)
          .map(({ slug, name, role }) => ({ slug, name, role })),
        signInMethods: accounts
          .filter((entry) => entry.userId === row.id)
          .map((entry) => entry.providerId)
      }).pipe(Effect.orDie)
    )
  })

  const userColumns = {
    id: user.id,
    name: user.name,
    email: user.email,
    image: user.image,
    createdAt: user.createdAt,
    // Matches Better Auth's admin plugin and BearerAuth: a ban with a past
    // expiry no longer counts.
    disabled: sql<boolean>`coalesce(${user.banned}, false) and (${user.banExpires} is null or ${user.banExpires} > now())`,
    sort: sortKey
  }

  const list = Effect.fn("InstanceUsers.list")(function* (
    query: InstanceUsersQuery
  ) {
    const cursor = tryDecodeCursor(query.cursor)
    const q = query.q?.trim()
    const rows = yield* db
      .select(userColumns)
      .from(user)
      .where(
        and(
          q
            ? or(ilike(user.name, `%${q}%`), ilike(user.email, `%${q}%`))
            : undefined,
          cursor === undefined
            ? undefined
            : or(
                gt(sortKey, cursor.sort),
                and(eq(sortKey, cursor.sort), gt(user.id, cursor.id))
              )
        )
      )
      .orderBy(asc(sortKey), asc(user.id))
      .limit(INSTANCE_USERS_LIMIT + 1)
      .pipe(Effect.orDie)
    const page = rows.slice(0, INSTANCE_USERS_LIMIT)
    const last = page.at(-1)
    return {
      items: yield* describe(page),
      nextCursor:
        rows.length > INSTANCE_USERS_LIMIT && last !== undefined
          ? encodeCursor({ id: last.id, sort: last.sort })
          : null
    }
  })

  const get = Effect.fn("InstanceUsers.get")(function* (userId: string) {
    const [row] = yield* db
      .select(userColumns)
      .from(user)
      .where(eq(user.id, userId))
      .pipe(Effect.orDie)
    if (row === undefined) return yield* new NotFound()
    const [described] = yield* describe([row])
    const [sessions] = yield* db
      .select({ active: count() })
      .from(session)
      .where(and(eq(session.userId, userId), gt(session.expiresAt, sql`now()`)))
      .pipe(Effect.orDie)
    return yield* decodeDetail({
      ...described,
      activeSessions: sessions?.active ?? 0
    }).pipe(Effect.orDie)
  })

  const changeEmail = Effect.fn("InstanceUsers.changeEmail")(function* (
    actor: Actor,
    userId: string,
    email: string
  ) {
    const next = email.trim().toLowerCase()
    const [current] = yield* db
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, userId))
      .pipe(Effect.orDie)
    if (current === undefined) return yield* new NotFound()
    if (current.email === next) return yield* get(userId)
    if (yield* admins.isAdmin({ id: userId, email: current.email }))
      return yield* new Forbidden()
    const [taken] = yield* db
      .select({ name: user.name, email: user.email })
      .from(user)
      .where(and(eq(sql`lower(${user.email})`, next), ne(user.id, userId)))
      .pipe(Effect.orDie)
    if (taken !== undefined)
      return yield* new EmailTaken({ name: taken.name || taken.email })
    yield* db
      .update(user)
      .set({ email: next, emailVerified: false })
      .where(eq(user.id, userId))
      .pipe(Effect.orDie)
    yield* Effect.logInfo("instance admin changed a user's email", {
      admin: actor.email,
      userId,
      from: current.email,
      to: next
    })
    return yield* get(userId)
  })

  const removeSignIn = Effect.fn("InstanceUsers.removeSignIn")(function* (
    actor: Actor,
    userId: string,
    providerId: string
  ) {
    const removed = yield* db
      .transaction(() =>
        Effect.gen(function* () {
          const rows = yield* db
            .delete(account)
            .where(
              and(
                eq(account.userId, userId),
                eq(account.providerId, providerId)
              )
            )
            .returning({ id: account.id })
          const released = isAvatarSource(providerId)
            ? yield* db
                .update(userSettings)
                .set({ avatarSource: null })
                .where(
                  and(
                    eq(userSettings.userId, userId),
                    eq(userSettings.avatarSource, providerId)
                  )
                )
                .returning({ userId: userSettings.userId })
            : []
          if (released.length > 0)
            yield* db
              .update(user)
              .set({ image: null })
              .where(eq(user.id, userId))
          return rows.length
        })
      )
      .pipe(Effect.orDie)
    if (removed === 0) return yield* new NotFound()
    yield* Effect.logInfo("instance admin removed a sign-in method", {
      admin: actor.email,
      userId,
      provider: providerId
    })
    return yield* get(userId)
  })

  const findEmail = Effect.fn("InstanceUsers.findEmail")(function* (
    userId: string
  ) {
    const [row] = yield* db
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, userId))
      .pipe(Effect.orDie)
    if (row === undefined) return yield* new NotFound()
    return row.email
  })

  // Browser sessions plus every MCP and CLI grant: BearerAuth rejects a
  // token whose consent row is gone.
  const endSessions = (userId: string) =>
    Effect.all([
      db.delete(session).where(eq(session.userId, userId)),
      db.delete(oauthAccessToken).where(eq(oauthAccessToken.userId, userId)),
      db.delete(oauthRefreshToken).where(eq(oauthRefreshToken.userId, userId)),
      db.delete(oauthConsent).where(eq(oauthConsent.userId, userId))
    ])

  const signOut = Effect.fn("InstanceUsers.signOut")(function* (
    actor: Actor,
    userId: string
  ) {
    yield* findEmail(userId)
    yield* db.transaction(() => endSessions(userId)).pipe(Effect.orDie)
    yield* Effect.logInfo("instance admin signed a user out everywhere", {
      admin: actor.email,
      userId
    })
    return yield* get(userId)
  })

  // Disabling bans the account in Better Auth, which refuses new sessions,
  // and ends the current ones. Server admins can't be disabled, which also
  // keeps an admin from locking themselves out.
  const setDisabled = Effect.fn("InstanceUsers.setDisabled")(function* (
    actor: Actor,
    userId: string,
    disabled: boolean
  ) {
    const email = yield* findEmail(userId)
    if (disabled && (yield* admins.isAdmin({ id: userId, email })))
      return yield* new Forbidden()
    yield* db
      .transaction(() =>
        Effect.gen(function* () {
          yield* db
            .update(user)
            .set({ banned: disabled, banReason: null, banExpires: null })
            .where(eq(user.id, userId))
          if (disabled) yield* endSessions(userId)
        })
      )
      .pipe(Effect.orDie)
    yield* Effect.logInfo(
      disabled
        ? "instance admin disabled a user"
        : "instance admin re-enabled a user",
      { admin: actor.email, userId }
    )
    return yield* get(userId)
  })

  return InstanceUsers.of({
    list,
    get,
    changeEmail,
    removeSignIn,
    signOut,
    setDisabled
  })
})

export const layer = Layer.effect(InstanceUsers, make)
