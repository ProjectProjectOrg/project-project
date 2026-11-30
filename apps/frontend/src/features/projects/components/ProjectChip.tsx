import type { Project } from "@pp/shared"
import { Chip } from "@pp/ui/chip"

import { ProjectIconTile } from "@/features/projects/components/ProjectIconTile"

export function ProjectChip({
  orgSlug,
  project
}: Readonly<{ orgSlug: string; project: Project }>) {
  return (
    <Chip className="max-w-40">
      <ProjectIconTile
        orgSlug={orgSlug}
        icon={project.icon}
        iconImage={project.iconImage}
        color={project.color}
        tone={project.tone}
        colors={project.colors}
        size="row"
        seed={project.slug}
      />
      <span className="truncate">{project.name}</span>
    </Chip>
  )
}
