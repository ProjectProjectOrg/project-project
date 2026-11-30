import { createFileRoute } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import { SlackAccountPage } from "@/features/slack/components/SlackAccountPage"
import { m } from "@/paraglide/messages"

const Search = Schema.Struct({
  slackError: Schema.optional(Schema.NonEmptyString)
})

export const Route = createFileRoute(
  "/_authed/settings/profile/connections/slack"
)({
  component: SlackAccountPage,
  validateSearch: Schema.toStandardSchemaV1(Search),
  loader: () => ({ crumb: Crumb.static({ label: m.slack_profile_title() }) })
})
