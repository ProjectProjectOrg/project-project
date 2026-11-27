import { createFileRoute, redirect } from "@tanstack/react-router"

export const Route = createFileRoute("/_authed/orgs/$orgSlug/")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/orgs/$orgSlug/inbox",
      params,
      replace: true
    })
  }
})
