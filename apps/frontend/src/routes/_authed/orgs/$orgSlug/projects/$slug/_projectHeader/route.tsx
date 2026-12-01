import { createFileRoute } from "@tanstack/react-router"

import { ProjectHeaderLayout } from "@/features/projects/components/ProjectHeaderLayout"

export const Route = createFileRoute(
  "/_authed/orgs/$orgSlug/projects/$slug/_projectHeader"
)({
  component: ProjectHeaderLayout
})
