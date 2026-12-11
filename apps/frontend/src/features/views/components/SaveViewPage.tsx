import { useAtomValue } from "@effect/atom-react"

import type { CommandPageProps } from "@/features/command-menu/lib/commandPages"
import { projectRequest } from "@/features/projects/atoms/projects"
import { ProjectContext } from "@/features/projects/hooks/useProject"
import { saveViewRequest } from "@/features/views/atoms/saveViewRequest"
import { CreateViewForm } from "@/features/views/components/ViewComposer"

export function SaveViewPage({ env }: CommandPageProps) {
  const request = useAtomValue(saveViewRequest)
  if (request === null) return null
  return (
    <ProjectContext value={projectRequest(request.orgSlug, request.slug)}>
      <CreateViewForm
        settings={request.settings}
        initial={request.initial}
        initialScope={request.scope}
        onDone={() => {
          env.registry.set(saveViewRequest, null)
          env.close()
        }}
      />
    </ProjectContext>
  )
}
