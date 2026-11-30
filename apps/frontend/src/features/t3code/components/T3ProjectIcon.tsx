import type { T3CodeProject } from "@pp/shared"
import { Folder } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { useState } from "react"

const GITHUB = /^github\.com\/([^/]+\/[^/]+)$/i

export const t3ProjectIconUrl = (
  orgSlug: string,
  project: Pick<T3CodeProject, "repository" | "faviconPath">
) => {
  const repo = GITHUB.exec(project.repository ?? "")?.[1]
  if (repo === undefined || project.faviconPath === null) return null
  const query = new URLSearchParams({ repo, path: project.faviconPath })
  return `/api/orgs/${orgSlug}/t3code/icon?${query.toString()}`
}

export function T3ProjectIcon({
  orgSlug,
  project,
  className
}: Readonly<{
  orgSlug: string
  project: Pick<T3CodeProject, "repository" | "faviconPath"> | null
  className?: string
}>) {
  const src = project === null ? null : t3ProjectIconUrl(orgSlug, project)
  const [failed, setFailed] = useState<string | null>(null)
  if (src === null || failed === src) {
    return <Folder className={cn("shrink-0", className)} strokeWidth={1.75} />
  }
  return (
    <img
      src={src}
      alt=""
      data-leading-icon
      draggable={false}
      onError={() => setFailed(src)}
      className={cn("shrink-0 rounded-xs object-contain", className)}
    />
  )
}
