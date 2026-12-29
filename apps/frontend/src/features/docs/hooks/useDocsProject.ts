import { useParams, useSearch } from "@tanstack/react-router"

export function useDocsProject() {
  const slug = useParams({ strict: false, select: (params) => params.slug })
  const project = useSearch({
    strict: false,
    select: (search) => search.project
  })
  return slug ?? project ?? null
}
