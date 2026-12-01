import { createFileRoute } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import {
  githubIntegration,
  githubOrgRequest
} from "@/features/github/atoms/github"
import { GithubIntegrationPage } from "@/features/github/components/GithubIntegrationPage"
import { m } from "@/paraglide/messages"

const GithubIntegrationSearchSchema = Schema.Struct({
  installChoice: Schema.optional(Schema.String)
})

export const Route = createFileRoute(
  "/_authed/settings/orgs/$orgSlug/integrations/github"
)({
  component: GithubIntegrationPage,
  validateSearch: Schema.toStandardSchemaV1(GithubIntegrationSearchSchema),
  loader: ({ context: { registry }, params: { orgSlug } }) => {
    registry.mount(githubIntegration(githubOrgRequest(orgSlug)))()
    return {
      crumb: Crumb.static({ label: m.project_settings_github_heading() })
    }
  }
})
