import { createFileRoute } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import { GithubAccountPage } from "@/features/github/components/GithubAccountPage"
import { m } from "@/paraglide/messages"

const Search = Schema.Struct({
  error: Schema.optional(Schema.NonEmptyString)
})

export const Route = createFileRoute(
  "/_authed/settings/profile/connections/github"
)({
  component: GithubAccountPage,
  validateSearch: Schema.toStandardSchemaV1(Search),
  loader: () => ({ crumb: Crumb.static({ label: m.profile_github_title() }) })
})
