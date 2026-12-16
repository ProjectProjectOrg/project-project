import { useAtomValue } from "@effect/atom-react"
import { ProjectPolicy } from "@pp/access/policies"
import { Button } from "@pp/ui/button"
import { FilePlus2 } from "@pp/ui/icons"
import * as Result from "effect/reactivity/AsyncResult"

import { PageContainer, PageHeader } from "@/components/shell/Page"
import { docsFor, docsRequest } from "@/features/docs/atoms/docs"
import { useCreateDoc } from "@/features/docs/hooks/useCreateDoc"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { useProjectActor } from "@/hooks/useActor"
import { m } from "@/paraglide/messages"

export function DocsHome() {
  const { orgSlug, slug } = useProjectRoute()
  const result = useAtomValue(docsFor(docsRequest(orgSlug, slug)))
  const canWrite = ProjectPolicy.canWriteDocs(useProjectActor())
  const createDoc = useCreateDoc()
  const empty = Result.isSuccess(result) && result.value.docs.length === 0
  return (
    <PageContainer width="focused">
      <PageHeader>
        <h1>{m.project_docs_title()}</h1>
        <p>
          {empty ? m.project_docs_home_empty() : m.project_docs_home_pick()}
        </p>
      </PageHeader>
      {canWrite ? (
        <div>
          <Button
            variant="secondary"
            onClick={() => void createDoc({ orgSlug, slug, parentId: null })}
          >
            <FilePlus2 />
            {m.project_docs_new_doc()}
          </Button>
        </div>
      ) : null}
    </PageContainer>
  )
}
