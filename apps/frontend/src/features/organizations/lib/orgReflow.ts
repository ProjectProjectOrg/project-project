import type { Org } from "@pp/shared"

export const nextActiveOrgSlug = (
  orgs: ReadonlyArray<Org>,
  removedSlug: string
) => orgs.find((org) => org.slug !== removedSlug)?.slug ?? null
