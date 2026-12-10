import { Db } from "@pp/db"
import { user } from "@pp/db/schema"
import { eq } from "drizzle-orm"
import * as Config from "effect/Config"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

export const parseAdminEmails = (value: string) =>
  new Set(
    value
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter((email) => email.length > 0)
  )

export class InstanceAdmins extends Context.Service<
  InstanceAdmins,
  Readonly<{
    // Listed in INSTANCE_ADMINS and verified: a Microsoft sign-in can create
    // an account with an address it never proved, which must not make anyone
    // an admin.
    isAdmin: (
      account: Readonly<{ id: string; email: string }>
    ) => Effect.Effect<boolean>
  }>
>()("@pp/server-core/instance/InstanceAdmins") {}

const make = Effect.gen(function* () {
  const db = yield* Db
  const emails = parseAdminEmails(
    yield* Config.String("INSTANCE_ADMINS").pipe(Config.withDefault(""))
  )
  const listed = (email: string) => emails.has(email.trim().toLowerCase())
  const isAdmin = Effect.fn("InstanceAdmins.isAdmin")(function* (
    account: Readonly<{ id: string; email: string }>
  ) {
    if (!listed(account.email)) return false
    const [row] = yield* db
      .select({ verified: user.emailVerified })
      .from(user)
      .where(eq(user.id, account.id))
      .pipe(Effect.orDie)
    return row?.verified === true
  })
  return InstanceAdmins.of({ isAdmin })
}).pipe(Effect.orDie)

export const layer = Layer.effect(InstanceAdmins, make)
