import type { DocSpaceRef } from "@pp/shared"

export type DocSearch = Readonly<{ project?: string }>

export const docSearch = (project: string | null) =>
  (project === null ? {} : { project }) satisfies DocSearch

export const docPath = (orgSlug: string, id: string) =>
  `/orgs/${orgSlug}/docs/${id}`

export const docLink = (orgSlug: string, id: string, project: string | null) =>
  ({
    to: "/orgs/$orgSlug/docs/$id",
    params: { orgSlug, id },
    search: docSearch(project)
  }) as const

export const spaceDocsLink = (orgSlug: string, space: DocSpaceRef) =>
  space.kind === "project"
    ? ({
        to: "/orgs/$orgSlug/projects/$slug/docs",
        params: { orgSlug, slug: space.projectSlug }
      } as const)
    : ({
        to: `/orgs/$orgSlug/docs/${space.kind}`,
        params: { orgSlug }
      } as const)
