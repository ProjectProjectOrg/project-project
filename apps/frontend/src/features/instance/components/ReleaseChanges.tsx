import type { ChangelogItem } from "@pp/shared"

import { m } from "@/paraglide/messages"

import { AREA_ICONS, areaLabel, OTHER_AREA_ICON } from "../lib/changelogAreas"
import { type AreaRun, groupByArea } from "../lib/releaseView"

export function AreaRuns({
  items,
  repository
}: Readonly<{
  items: ReadonlyArray<ChangelogItem>
  repository: string | null
}>) {
  const runs = groupByArea(items)
  const [only] = runs
  if (runs.length === 1 && only?.area === null)
    return <Lines items={only.items} repository={repository} />
  return (
    <div className="@container flex flex-col gap-7">
      {runs.map((run) => (
        <Run key={run.area ?? "other"} run={run} repository={repository} />
      ))}
    </div>
  )
}

function Run({
  run,
  repository
}: Readonly<{ run: AreaRun; repository: string | null }>) {
  const Icon = run.area === null ? OTHER_AREA_ICON : AREA_ICONS[run.area]
  return (
    <div className="grid items-start gap-y-2 @[32rem]:grid-cols-[6.5rem_minmax(0,1fr)] @[32rem]:gap-x-4">
      {/* As tall as a change's first line, so the label and its icon sit
          centred on it. */}
      <p className="flex h-6 items-center gap-2 text-caption font-semibold text-muted-foreground">
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span>
          {run.area === null
            ? m.profile_changelog_area_other()
            : areaLabel(run.area)}
        </span>
      </p>
      <Lines items={run.items} repository={repository} />
    </div>
  )
}

function Lines({
  items,
  repository
}: Readonly<{
  items: ReadonlyArray<ChangelogItem>
  repository: string | null
}>) {
  return (
    <ul className="flex flex-col gap-2.5 text-title-compact leading-6 text-pretty">
      {items.map((item) => (
        <li key={item.text}>
          {item.text}
          <PullRequests prs={item.prs} repository={repository} />
        </li>
      ))}
    </ul>
  )
}

export function PullRequests({
  prs,
  repository
}: Readonly<{ prs: ReadonlyArray<number>; repository: string | null }>) {
  if (prs.length === 0) return null
  return (
    <span className="ml-2 inline-flex gap-1.5 align-baseline text-caption text-muted-foreground tabular-nums">
      {prs.map((pr) =>
        repository === null ? (
          <span key={pr}>#{pr}</span>
        ) : (
          <a
            key={pr}
            href={`${repository}/pull/${pr}`}
            target="_blank"
            rel="noreferrer"
            aria-label={m.profile_changelog_pr({ number: pr })}
            className="focus-ring rounded-sm underline-offset-2 transition-colors hover:text-foreground hover:underline"
          >
            #{pr}
          </a>
        )
      )}
    </span>
  )
}
