import { createFileRoute } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import { T3CodeAccountPage } from "@/features/t3code/components/T3CodeAccountPage"
import { m } from "@/paraglide/messages"

const Search = Schema.Struct({
  t3codeError: Schema.optional(Schema.NonEmptyString),
  t3codeConnected: Schema.optional(Schema.Literal("1"))
})

export const Route = createFileRoute(
  "/_authed/settings/profile/connections/t3code"
)({
  component: T3CodeAccountPage,
  validateSearch: Schema.toStandardSchemaV1(Search),
  loader: () => ({ crumb: Crumb.static({ label: m.t3code_profile_title() }) })
})
