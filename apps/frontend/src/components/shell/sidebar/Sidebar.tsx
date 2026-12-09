import type { User } from "@pp/shared"
import { SidebarPanel } from "@pp/ui/sidebar"
import {
  useLocation,
  useMatches,
  useParams,
  useRouter,
  useSearch
} from "@tanstack/react-router"
import { useEffect, useState } from "react"

import { SettingsSidebar } from "@/components/shell/settings/SettingsSidebar"
import { AppRail } from "@/components/shell/sidebar/AppRail"
import { DashboardPanel } from "@/components/shell/sidebar/DashboardPanel"
import { PanelHeader } from "@/components/shell/sidebar/PanelHeader"
import { ProjectPanel } from "@/components/shell/sidebar/ProjectPanel"
import {
  DASHBOARD_PANEL,
  isSettingsPath,
  railOrder,
  SETTINGS_PANEL,
  sidebarScope,
  SidebarScope
} from "@/components/shell/sidebar/sidebarRoute"
import { usePanelTransition } from "@/components/shell/sidebar/usePanelTransition"
import { WhatsNewCard } from "@/features/instance/components/WhatsNewCard"
import { ProjectBannerWarmup } from "@/features/projects/components/ProjectBannerWarmup"
import { useScopedProject } from "@/features/projects/hooks/useScopedProject"

function settingsScope(
  routeScope: SidebarScope,
  inSettings: boolean,
  settingsProject: Readonly<{ slug: string }> | null
) {
  return inSettings &&
    !SidebarScope.$is("project")(routeScope) &&
    settingsProject !== null
    ? SidebarScope.project({
        slug: settingsProject.slug,
        route: { page: "settings", sub: null },
        viewing: null
      })
    : routeScope
}

export function Sidebar({ user }: Readonly<{ user: User }>) {
  return (
    <aside className="row-span-2 hidden lg:flex">
      <SidebarContent user={user} />
    </aside>
  )
}

export function SidebarContent({ user }: Readonly<{ user: User }>) {
  const {
    orgSlug,
    slug,
    inSettings,
    backHref,
    settingsProject,
    projects,
    scope,
    inProject,
    project,
    panelKey
  } = useSidebarRoute(user)
  const transition = usePanelTransition(panelKey, railOrder(projects))

  return (
    <div className="flex h-full min-h-0 w-full">
      <AppRail
        user={user}
        orgSlug={orgSlug}
        scope={scope}
        projects={projects}
      />
      {orgSlug === null
        ? null
        : projects.map((candidate) => (
            <ProjectBannerWarmup
              key={candidate.slug}
              orgSlug={orgSlug}
              project={candidate}
            />
          ))}
      <SidebarPanel
        panelKey={panelKey}
        transition={transition}
        footer={<WhatsNewCard />}
        header={
          inSettings ? undefined : (
            <PanelHeader orgSlug={orgSlug} project={project} />
          )
        }
      >
        {inSettings ? (
          <SettingsSidebar
            orgSlug={orgSlug}
            projectSlug={slug ?? null}
            project={settingsProject}
            backHref={backHref}
          />
        ) : project !== undefined && orgSlug !== null && inProject !== null ? (
          <ProjectPanel
            orgSlug={orgSlug}
            project={project}
            route={inProject.route}
            viewing={inProject.viewing}
          />
        ) : (
          <DashboardPanel
            orgSlug={orgSlug}
            page={SidebarScope.$is("dashboard")(scope) ? scope.page : null}
            projects={projects}
          />
        )}
      </SidebarPanel>
    </div>
  )
}

function useSidebarRoute(user: User) {
  const { orgSlug: routeOrgSlug, slug } = useParams({ strict: false })
  const orgSlug = routeOrgSlug ?? user.activeOrgSlug
  const pathname = useLocation({ select: (location) => location.pathname })
  const sprint = useSearch({ strict: false, select: (search) => search.sprint })
  const inSettings = useMatches({
    select: (matches) => isSettingsPath(matches.at(-1)?.pathname ?? "")
  })
  const backHref = useSettingsBackHref()

  // In settings the rail switches projects: the one the settings show is
  // lit, and every tile opens its own project's settings.
  const { project: settingsProject, projects } = useScopedProject(
    orgSlug,
    slug ?? null
  )
  const scope = settingsScope(
    sidebarScope(pathname, orgSlug, sprint),
    inSettings,
    settingsProject
  )
  const inProject = SidebarScope.$is("project")(scope) ? scope : null
  const project =
    inProject === null
      ? undefined
      : projects.find((candidate) => candidate.slug === inProject.slug)
  const panelKey = inSettings
    ? SETTINGS_PANEL
    : project === undefined
      ? DASHBOARD_PANEL
      : project.slug
  return {
    orgSlug,
    slug,
    inSettings,
    backHref,
    settingsProject,
    projects,
    scope,
    inProject,
    project,
    panelKey
  }
}

function useSettingsBackHref() {
  const router = useRouter()
  const [backHref, setBackHref] = useState<string | null>(null)
  useEffect(
    () =>
      router.subscribe("onBeforeNavigate", ({ fromLocation, toLocation }) => {
        if (
          fromLocation !== undefined &&
          !isSettingsPath(fromLocation.pathname) &&
          isSettingsPath(toLocation.pathname)
        )
          setBackHref(fromLocation.href)
      }),
    [router]
  )
  return backHref
}
