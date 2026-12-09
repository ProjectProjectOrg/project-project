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
    isAdmin: (email: string) => boolean
  }>
>()("@pp/server-core/instance/InstanceAdmins") {}

const make = Effect.gen(function* () {
  const emails = parseAdminEmails(
    yield* Config.String("INSTANCE_ADMINS").pipe(Config.withDefault(""))
  )
  return InstanceAdmins.of({
    isAdmin: (email) => emails.has(email.trim().toLowerCase())
  })
}).pipe(Effect.orDie)

export const layer = Layer.effect(InstanceAdmins, make)
