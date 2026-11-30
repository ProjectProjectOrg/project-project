import { createFileRoute, redirect } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

const ProfileSearch = Schema.Struct({
  error: Schema.optional(Schema.NonEmptyString),
  figmaError: Schema.optional(Schema.NonEmptyString)
})

export const Route = createFileRoute("/_authed/settings/profile/")({
  validateSearch: Schema.toStandardSchemaV1(ProfileSearch),
  beforeLoad: ({ search }) => {
    if (search.error) {
      throw redirect({
        to: "/settings/profile/connections/github",
        search: { error: search.error },
        replace: true
      })
    }
    if (search.figmaError) {
      throw redirect({
        to: "/settings/profile/connections/figma",
        search: { figmaError: search.figmaError },
        replace: true
      })
    }
    throw redirect({ to: "/settings/profile/account", replace: true })
  }
})
