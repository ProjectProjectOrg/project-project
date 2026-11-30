import { createFileRoute } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import { FigmaAccountPage } from "@/features/figma/components/FigmaAccountPage"
import { m } from "@/paraglide/messages"

const Search = Schema.Struct({
  figmaError: Schema.optional(Schema.NonEmptyString)
})

export const Route = createFileRoute(
  "/_authed/settings/profile/connections/figma"
)({
  component: FigmaAccountPage,
  validateSearch: Schema.toStandardSchemaV1(Search),
  loader: () => ({ crumb: Crumb.static({ label: m.figma_profile_title() }) })
})
