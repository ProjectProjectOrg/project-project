import {
  projectRef,
  type T3CodeCapabilities,
  type T3CodeModelSelection,
  type T3CodeOrgProjects,
  type T3CodeProjectRef,
  type T3CodeWorkspace
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { Folder, FolderGit2 } from "@pp/ui/icons"

import {
  environmentOf,
  repositoryDetail,
  t3ProjectKey,
  t3ProjectsByEnvironment
} from "@/features/t3code/lib/launchOptions"
import { m } from "@/paraglide/messages"

import { ModelCombobox } from "./ModelCombobox"
import { SearchPicker } from "./SearchPicker"
import { T3ProjectIcon } from "./T3ProjectIcon"

export type StartChoices = Readonly<{
  t3Project: T3CodeProjectRef | null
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
  const key =
    choices.t3Project === null ? null : t3ProjectKey(choices.t3Project)
  const chosen =
    t3Projects.find((project) => t3ProjectKey(project) === key) ?? null
  const environment =
    projects === null || choices.t3Project === null
      ? null
      : environmentOf(projects, choices.t3Project.environmentId)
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
        value={key}
        display={
          choices.t3Project === null
            ? m.t3code_projects_not_set()
            : m.t3code_projects_on_environment({
                project: chosen?.title ?? choices.t3Project.title,
                environment:
                  environment?.label ?? choices.t3Project.environmentId
              })
        }
        searchPlaceholder={m.t3code_projects_search()}
        noMatch={m.t3code_projects_no_match()}
        disabled={projects === null}
        groups={
          projects === null
            ? []
            : t3ProjectsByEnvironment(projects).map((group) => ({
                label: group.environment.label,
                items: group.projects.map((project) => ({
                  value: t3ProjectKey(project),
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
              }))
        }
        onChange={(picked) => {
          const project = t3Projects.find(
            (candidate) => t3ProjectKey(candidate) === picked
          )
          if (project !== undefined) {
            onChange({ t3Project: projectRef(project) })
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
