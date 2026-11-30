import type {
  T3CodeCapabilities,
  T3CodeModelSelection,
  T3CodeOrgProjects,
  T3CodeWorkspace
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { Folder, FolderGit2 } from "@pp/ui/icons"

import { repositoryDetail } from "@/features/t3code/lib/launchOptions"
import { m } from "@/paraglide/messages"

import { ModelCombobox } from "./ModelCombobox"
import { SearchPicker } from "./SearchPicker"
import { T3ProjectIcon } from "./T3ProjectIcon"

type Project = Readonly<{ id: string; title: string }>

/** What this start uses: the member's settings, changed for it alone. */
export type StartChoices = Readonly<{
  t3Project: Project | null
  modelSelection: T3CodeModelSelection | null
  workspace: T3CodeWorkspace
}>

const WORKSPACE_LABELS = {
  worktree: m.t3code_launch_workspace_worktree,
  root: m.t3code_launch_workspace_root
} satisfies Record<T3CodeWorkspace, () => string>

const iconClass = "size-3.5 shrink-0"

const WORKSPACE_ICONS = { worktree: FolderGit2, root: Folder } as const

function WorkspaceIcon({
  workspace
}: Readonly<{ workspace: keyof typeof WORKSPACE_ICONS }>) {
  const Icon = WORKSPACE_ICONS[workspace]
  return <Icon className={iconClass} strokeWidth={1.75} />
}

/**
 * The start's tray, like the new-ticket tray: where it opens, the model and
 * effort, and the working copy. Each opens its own picker and changes this
 * start only.
 */
export function StartFields({
  orgSlug,
  choices,
  projects,
  capabilities,
  onChange
}: Readonly<{
  orgSlug: string
  choices: StartChoices
  projects: T3CodeOrgProjects | null
  capabilities: T3CodeCapabilities | null
  onChange: (patch: Partial<StartChoices>) => void
}>) {
  const t3Projects = projects?.t3Projects ?? []
  const chosen =
    t3Projects.find((project) => project.id === choices.t3Project?.id) ?? null
  return (
    <>
      <SearchPicker
        trigger="chip"
        icon={
          <T3ProjectIcon
            orgSlug={orgSlug}
            project={chosen}
            className={iconClass}
          />
        }
        label={m.t3code_start_project_label()}
        value={choices.t3Project?.id ?? null}
        display={choices.t3Project?.title ?? m.t3code_projects_not_set()}
        searchPlaceholder={m.t3code_projects_search()}
        noMatch={m.t3code_projects_no_match()}
        disabled={projects === null}
        groups={[
          {
            items: t3Projects.map((project) => ({
              value: project.id,
              label: project.title,
              detail: repositoryDetail(project.title, project.repository),
              icon: (
                <T3ProjectIcon
                  orgSlug={orgSlug}
                  project={project}
                  className="size-4"
                />
              )
            }))
          }
        ]}
        onChange={(id) => {
          const picked = t3Projects.find((project) => project.id === id)
          if (picked !== undefined) {
            onChange({ t3Project: { id: picked.id, title: picked.title } })
          }
        }}
      />
      <ModelCombobox
        trigger="chip"
        selection={choices.modelSelection}
        capabilities={capabilities}
        onChange={(modelSelection) => onChange({ modelSelection })}
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              tone="strong"
              size="sm"
              aria-label={m.t3code_launch_workspace_label()}
            />
          }
        >
          <WorkspaceIcon workspace={choices.workspace} />
          {WORKSPACE_LABELS[choices.workspace]()}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={6} className="w-52">
          <DropdownMenuRadioGroup
            value={choices.workspace}
            onValueChange={(workspace) =>
              onChange({
                workspace: workspace === "root" ? "root" : "worktree"
              })
            }
            items={(["worktree", "root"] as const).map((workspace) => ({
              value: workspace,
              textValue: WORKSPACE_LABELS[workspace](),
              closeOnClick: true,
              label: (
                <>
                  <WorkspaceIcon workspace={workspace} />
                  {WORKSPACE_LABELS[workspace]()}
                </>
              )
            }))}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
