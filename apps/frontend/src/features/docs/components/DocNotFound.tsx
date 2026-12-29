import { NotFoundPage } from "@/components/shell/NotFoundPage"
import { m } from "@/paraglide/messages"

export function DocNotFound() {
  return (
    <NotFoundPage
      contained
      title={m.project_docs_not_found_title()}
      body={m.project_docs_not_found_body()}
    />
  )
}
