import { useAtomSet, useAtomValue } from "@effect/atom-react"
import {
  projectRef,
  type T3CodeOrgProjects,
  type T3CodeProjectChoice
} from "@pp/shared"

import { AsyncView } from "@/components/shell/AsyncView"
import { SettingsGroup } from "@/components/shell/settings/SettingsGroup"
import {
  SettingsRow,
  SettingsSection
} from "@/components/shell/settings/SettingsSection"
import { SettingsSkeleton } from "@/components/shell/settings/SettingsSkeleton"
import { userOrgs } from "@/features/organizations/atoms/orgs"
import {
  setT3CodeProjectAtom,
  type T3CodeOrgProjectsRequest,
  t3codeOrgProjectsAtom,
  t3codeOrgProjectsRequest
} from "@/features/t3code/atoms/t3code"
import {
  effectiveT3Project,
  environmentOf,
  repositoryDetail,
  t3ProjectKey,
  t3ProjectsByEnvironment
} from "@/features/t3code/lib/launchOptions"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

import { SearchPicker } from "./SearchPicker"

export function T3CodeProjects() {
  const orgs = useAtomValue(userOrgs())
  return (
    <AsyncView
      result={orgs}
      contained
      onInitial={() => <SettingsSkeleton rows={2} />}
      onFailure={() => (
        <SettingsGroup>
          <SettingsRow label={m.t3code_projects_orgs_error()} />
        </SettingsGroup>
      )}
      onSuccess={({ value }) =>
        value.map((org) => (
          <OrgProjects key={org.slug} orgSlug={org.slug} orgName={org.name} />
        ))
      }
    />
  )
}

function OrgProjects({
  orgSlug,
  orgName
}: Readonly<{ orgSlug: string; orgName: string }>) {
  const req = t3codeOrgProjectsRequest(orgSlug)
  const projects = useAtomValue(t3codeOrgProjectsAtom(req))
  return (
    <SettingsSection
      title={m.t3code_projects_title({ org: orgName })}
      description={m.t3code_projects_description()}
    >
      <AsyncView
        result={projects}
        contained
        onInitial={() => <SettingsSkeleton rows={2} />}
        onFailure={() => (
          <SettingsGroup>
            <SettingsRow label={m.t3code_projects_error()} />
          </SettingsGroup>
        )}
        onSuccess={({ value }) => (
          <SettingsGroup>
            {value.projects.length === 0 ? (
              <SettingsRow label={m.t3code_projects_empty()} />
            ) : (
              value.projects.map((project) => (
                <ProjectRow
                  key={project.slug}
                  req={req}
                  view={value}
                  project={project}
                />
              ))
            )}
          </SettingsGroup>
        )}
      />
    </SettingsSection>
  )
}

const pickerItem = (t3Project: T3CodeOrgProjects["t3Projects"][number]) => ({
  value: t3ProjectKey(t3Project),
  label: t3Project.title,
  detail: repositoryDetail(t3Project.title, t3Project.repository)
})

function ProjectRow({
  req,
  view,
  project
}: Readonly<{
  req: T3CodeOrgProjectsRequest
  view: T3CodeOrgProjects
  project: T3CodeProjectChoice
}>) {
  const mutation = setT3CodeProjectAtom({ req, slug: project.slug })
  const set = useAtomSet(mutation)
  const state = useAtomValue(mutation)
  const effective = effectiveT3Project(project)
  const environment =
    effective === null
      ? null
      : environmentOf(view, effective.project.environmentId)
  const byKey = new Map(
    view.t3Projects.map((t3Project) => [t3ProjectKey(t3Project), t3Project])
  )
  const matches = project.matches.flatMap((match) => {
    const found = byKey.get(t3ProjectKey(match))
    return found === undefined ? [] : [found]
  })

  return (
    <SettingsRow
      label={project.name}
      description={
        effective === null
          ? m.t3code_projects_none()
          : environment?.status === "unreachable"
            ? m.t3code_projects_unreachable({ environment: environment.label })
            : effective.source === "chosen"
              ? m.t3code_projects_chosen()
              : m.t3code_projects_suggested()
      }
      error={mutationErrorText(state)}
    >
      <SearchPicker
        label={project.name}
        value={effective === null ? null : t3ProjectKey(effective.project)}
        display={
          effective === null
            ? m.t3code_projects_not_set()
            : m.t3code_projects_on_environment({
                project:
                  byKey.get(t3ProjectKey(effective.project))?.title ??
                  effective.project.title,
                environment:
                  environment?.label ?? effective.project.environmentId
              })
        }
        searchPlaceholder={m.t3code_projects_search()}
        noMatch={m.t3code_projects_no_match()}
        groups={[
          ...(matches.length === 0
            ? []
            : [
                {
                  label: m.t3code_projects_group_match(),
                  items: matches.map((match) => ({
                    ...pickerItem(match),
                    detail:
                      environmentOf(view, match.environmentId)?.label ??
                      undefined
                  }))
                }
              ]),
          ...t3ProjectsByEnvironment(view, matches).map((group) => ({
            label: group.environment.label,
            items: group.projects.map(pickerItem)
          }))
        ]}
        onChange={(key) => {
          const picked = byKey.get(key)
          if (picked !== undefined) set({ project: projectRef(picked) })
        }}
      />
    </SettingsRow>
  )
}
