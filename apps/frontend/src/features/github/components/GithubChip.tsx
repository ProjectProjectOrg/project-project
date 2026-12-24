import type { GithubConnection } from "@pp/shared"
import { Button, ButtonLabel } from "@pp/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import {
  AlertTriangle,
  ChevronDown,
  ExternalLink,
  GitBranch as GithubIcon,
  Settings2
} from "@pp/ui/icons"
import { MenuNote } from "@pp/ui/menu-note"
import { Link } from "@tanstack/react-router"

import { ConnectMenu } from "@/features/github/components/ConnectMenu"
import { useCanManageGithub } from "@/features/github/hooks/useCanManageGithub"
import { useGithubWarning } from "@/features/github/hooks/useGithubWarning"
import { repoUrl } from "@/features/github/lib/branchUrl"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { m } from "@/paraglide/messages"

function RepoName({ owner, name }: Readonly<{ owner: string; name: string }>) {
  return (
    <span className="flex min-w-0">
      <span className="min-w-4 truncate text-muted-foreground">{owner}/</span>
      <span className="max-w-[calc(100%-1rem)] shrink-0 truncate text-foreground">
        {name}
      </span>
    </span>
  )
}

export function GithubChip({
  repos
}: Readonly<{ repos: ReadonlyArray<GithubConnection> }>) {
  const { orgSlug, slug } = useProjectRoute()
  const canManage = useCanManageGithub(orgSlug)
  const warning = useGithubWarning(orgSlug, slug)

  const github = repos[0]
  if (github === undefined) {
    return canManage ? <ConnectMenu /> : null
  }
  const more = repos.length - 1

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="tertiary"
            size="sm"
            leadingIcon={warning ? AlertTriangle : GithubIcon}
            trailingIcon={ChevronDown}
            title={warning ?? undefined}
            aria-label={`${github.repoOwner}/${github.repoName}`}
            tone={warning ? "warning" : undefined}
          >
            <ButtonLabel>
              <span className="flex min-w-0 gap-1">
                <RepoName owner={github.repoOwner} name={github.repoName} />
                {more > 0 ? (
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {m.github_chip_more_repos({ count: more })}
                  </span>
                ) : null}
              </span>
            </ButtonLabel>
          </Button>
        }
      />
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className={more > 0 ? "w-72" : "w-60"}
      >
        {warning ? (
          <>
            <MenuNote tone="error">{warning}</MenuNote>
            <DropdownMenuSeparator />
          </>
        ) : null}
        {repos.map((repo) => (
          <DropdownMenuItem
            key={repo.repoId}
            render={
              <a href={repoUrl(repo)} target="_blank" rel="noreferrer">
                <ExternalLink />
                {more > 0 ? (
                  <RepoName owner={repo.repoOwner} name={repo.repoName} />
                ) : (
                  m.github_chip_open_on_github()
                )}
              </a>
            }
          />
        ))}
        {canManage ? (
          <DropdownMenuItem
            render={
              <Link
                to="/settings/orgs/$orgSlug/projects/$slug/integrations"
                params={{ orgSlug, slug }}
              >
                <Settings2 />
                {m.github_chip_repository_settings()}
              </Link>
            }
          />
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
