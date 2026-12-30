import { Badge } from "@pp/ui/badge"
import {
  Circle,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft
} from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"

import { checksColor } from "@/features/github/lib/checksColor"

const pullRequestIcons = {
  open: GitPullRequest,
  draft: GitPullRequestDraft,
  merged: GitMerge,
  closed: GitPullRequestClosed
}

const badgeTones = {
  open: "emerald",
  draft: "muted",
  merged: "violet",
  closed: "red"
} as const

export function PrLink({
  number,
  url,
  tone,
  checks
}: {
  number: number
  url: string
  tone: keyof typeof pullRequestIcons
  checks?: string
}) {
  const Icon = pullRequestIcons[tone]
  return (
    <Badge
      render={({ children, ...props }) => (
        <a
          {...props}
          href={url}
          draggable={false}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
        >
          {children}
        </a>
      )}
      tone={badgeTones[tone]}
      size="xs"
    >
      <Icon strokeWidth={1.75} />#{number}
      {checks && checks !== "none" && (
        <Circle
          className={cn("size-2 fill-current", checksColor(checks))}
          strokeWidth={0}
        />
      )}
    </Badge>
  )
}
