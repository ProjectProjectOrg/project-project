import { useAtomSet, useAtomValue } from "@effect/atom-react"
import type { T3CodeOrgProjects, T3CodeProjectChoice } from "@pp/shared"
import * as Result from "effect/reactivity/AsyncResult"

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
  t3codeOrgProjectsAtom
} from "@/features/t3code/atoms/t3code"
import {
  effectiveT3Project,
  repositoryDetail
} from "@/features/t3code/lib/launchOptions"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

import { SearchPicker } from "./SearchPicker"

/**
 * For each organization the member is in, which project in their T3 Code
 * each project's tickets start in.
 */
export function T3CodeProjects() {
  const orgs = useAtomValue(userOrgs())
  if (!Result.isSuccess(orgs)) return null
  return orgs.value.map((org) => (
    <OrgProjects key={org.slug} orgSlug={org.slug} orgName={org.name} />
  ))
}

function OrgProjects({
  orgSlug,
  orgName
}: Readonly<{ orgSlug: string; orgName: string }>) {
  const projects = useAtomValue(t3codeOrgProjectsAtom(orgSlug))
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
                  orgSlug={orgSlug}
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
  value: t3Project.id,
  label: t3Project.title,
  detail: repositoryDetail(t3Project.title, t3Project.repository)
})

function ProjectRow({
  orgSlug,
  view,
  project
}: Readonly<{
  orgSlug: string
  view: T3CodeOrgProjects
  project: T3CodeProjectChoice
}>) {
  const set = useAtomSet(setT3CodeProjectAtom(orgSlug))
  const state = useAtomValue(setT3CodeProjectAtom(orgSlug))
  const effective = effectiveT3Project(project)
  const suggested = view.t3Projects.find(
    (t3Project) => t3Project.id === project.suggestedT3ProjectId
  )
  const others = view.t3Projects.filter(
    (t3Project) => t3Project.id !== project.suggestedT3ProjectId
  )
  const titleOf = (id: string) =>
    view.t3Projects.find((t3Project) => t3Project.id === id)?.title ?? null

  return (
    <SettingsRow
      label={project.name}
      description={
        effective === null
          ? m.t3code_projects_none()
          : effective.source === "chosen"
            ? m.t3code_projects_chosen()
            : m.t3code_projects_suggested()
      }
      error={mutationErrorText(state)}
    >
      <SearchPicker
        label={project.name}
        value={effective?.id ?? null}
        display={
          effective === null
            ? m.t3code_projects_not_set()
            : (titleOf(effective.id) ??
              project.t3ProjectTitle ??
              m.t3code_projects_not_set())
        }
        searchPlaceholder={m.t3code_projects_search()}
        noMatch={m.t3code_projects_no_match()}
        groups={[
          ...(suggested === undefined
            ? []
            : [
                {
                  label: m.t3code_projects_group_match(),
                  items: [pickerItem(suggested)]
                }
              ]),
          {
            label: m.t3code_projects_group_all(),
            items: others.map(pickerItem)
          }
        ]}
        onChange={(t3ProjectId) =>
          set({
            slug: project.slug,
            t3ProjectId,
            t3ProjectTitle: titleOf(t3ProjectId)
          })
        }
      />
    </SettingsRow>
  )
}
