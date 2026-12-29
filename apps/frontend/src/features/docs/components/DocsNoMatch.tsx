import { Button } from "@pp/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from "@pp/ui/empty"
import { Search } from "@pp/ui/icons"

import { m } from "@/paraglide/messages"

export function DocsNoMatch({
  query,
  filtered,
  onClearSearch,
  onClearFilters
}: Readonly<{
  query: string
  filtered: boolean
  onClearSearch: () => void
  onClearFilters: () => void
}>) {
  const body = () => {
    if (query === "") return m.project_docs_no_match_filters_body()
    return filtered
      ? m.project_docs_no_match_search_filters_body()
      : m.project_docs_no_match_search_body()
  }
  return (
    <Empty intensity="subtle" animated={false} className="min-h-56">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Search strokeWidth={1.75} />
        </EmptyMedia>
        <EmptyTitle>
          {query === ""
            ? m.project_docs_no_match_filters_title()
            : m.project_docs_no_match_search_title({ query })}
        </EmptyTitle>
        <EmptyDescription>{body()}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {filtered ? (
          <Button variant="secondary" size="sm" onClick={onClearFilters}>
            {m.project_docs_clear_filters()}
          </Button>
        ) : (
          <Button variant="secondary" size="sm" onClick={onClearSearch}>
            {m.project_docs_search_clear()}
          </Button>
        )}
      </EmptyContent>
    </Empty>
  )
}
