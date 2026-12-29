import type { DocSpaceRef } from "@pp/shared"
import { Building2, UserRound } from "@pp/ui/icons"

import { useOrgProjects } from "@/features/projects/hooks/useOrgProjects"
import { m } from "@/paraglide/messages"

export function useSpaceView(orgSlug: string) {
  const projects = useOrgProjects(orgSlug)
  return (space: DocSpaceRef) => {
    if (space.kind === "project") {
      const project = projects.find((each) => each.slug === space.projectSlug)
      return {
        label: project?.name ?? space.projectSlug,
        mark: (
          <span aria-hidden className="grid size-4 shrink-0 place-items-center">
            <span
              className="size-2 rounded-xs"
              style={{ background: project?.color }}
            />
          </span>
        )
      }
    }
    return space.kind === "personal"
      ? {
          label: m.project_docs_place_personal(),
          mark: <UserRound className="size-4 shrink-0" strokeWidth={1.75} />
        }
      : {
          label: m.project_docs_place_general(),
          mark: <Building2 className="size-4 shrink-0" strokeWidth={1.75} />
        }
  }
}
