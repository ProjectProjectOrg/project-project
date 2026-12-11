import { useAtomRefresh, useAtomValue } from "@effect/atom-react"

import { AsyncView } from "@/components/shell/AsyncView"
import { ReadFailure } from "@/components/shell/ReadFailure"
import type { CommandPageProps } from "@/features/command-menu/lib/commandPages"
import { project, projectRequest } from "@/features/projects/atoms/projects"
import { ProjectContext } from "@/features/projects/hooks/useProject"
import {
  saveViewRequest,
  type SaveViewRequest
} from "@/features/views/atoms/saveViewRequest"
import { CreateViewForm } from "@/features/views/components/ViewComposer"

export function SaveViewPage({ env }: CommandPageProps) {
  const request = useAtomValue(saveViewRequest)
  if (request === null) return null
  return (
    <SaveViewForm
      request={request}
      onDone={() => {
        env.registry.set(saveViewRequest, null)
        env.close()
      }}
    />
  )
}

function SaveViewForm({
  request,
  onDone
}: Readonly<{ request: SaveViewRequest; onDone: () => void }>) {
  const req = projectRequest(request.orgSlug, request.slug)
  const result = useAtomValue(project(req))
  const refresh = useAtomRefresh(project(req))
  return (
    <AsyncView
      result={result}
      onInitial={() => null}
      onFailure={(failure) => (
        <ReadFailure failure={failure} onRetry={refresh} className="p-4" />
      )}
      onSuccess={({ value }) => (
        <ProjectContext value={req}>
          <CreateViewForm
            project={value}
            settings={request.settings}
            initial={request.initial}
            initialScope={request.scope}
            onDone={onDone}
          />
        </ProjectContext>
      )}
    />
  )
}
