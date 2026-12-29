import type { Me } from "@pp/shared"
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
import { DocsPanel } from "@/components/shell/sidebar/DocsPanel"
import { PanelHeader } from "@/components/shell/sidebar/PanelHeader"
import { ProjectPanel } from "@/components/shell/sidebar/ProjectPanel"
import {
  DASHBOARD_PANEL,
  DOCS_PANEL,
  INSTANCE_PANEL,
  isInstancePath,
  isSettingsPath,
  railOrder,
  SETTINGS_PANEL,
  sidebarScope,
  SidebarScope
} from "@/components/shell/sidebar/sidebarRoute"
import { usePanelTransition } from "@/components/shell/sidebar/usePanelTransition"
import { InstanceSidebar } from "@/features/instance/components/InstanceSidebar"
import { WhatsNewCard } from "@/features/instance/components/WhatsNewCard"
import { ProjectBannerWarmup } from "@/features/projects/components/ProjectBannerWarmup"
import { useScopedProject } from "@/features/projects/hooks/useScopedProject"
import { m } from "@/paraglide/messages"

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

export function Sidebar({ user }: Readonly<{ user: Me }>) {
  return (
    <aside className="row-span-2 hidden lg:flex">
      <SidebarContent user={user} />
    </aside>
  )
}

export function SidebarContent({ user }: Readonly<{ user: Me }>) {
  const {
    orgSlug,
    slug,
    inSettings,
    inInstance,
    backHref,
    settingsProject,
    projects,
    scope,
    inProject,
    project,
    inDocs,
    panelKey,
    savedView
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
          inSettings || inInstance ? undefined : (
            <PanelHeader
              orgSlug={orgSlug}
              project={project}
              title={
                inDocs === null
                  ? m.chrome_sidebar_dashboard()
                  : m.project_docs_title()
              }
            />
          )
        }
      >
        {inInstance ? (
          <InstanceSidebar orgSlug={orgSlug} backHref={backHref} />
        ) : inSettings ? (
          <SettingsSidebar
            orgSlug={orgSlug}
            projectSlug={slug ?? null}
            project={settingsProject}
            backHref={backHref}
          />
        ) : inDocs !== null && orgSlug !== null ? (
          <DocsPanel
            orgSlug={orgSlug}
            page={inDocs.page}
            viewing={inDocs.viewing}
          />
        ) : project !== undefined && orgSlug !== null && inProject !== null ? (
          <ProjectPanel
            orgSlug={orgSlug}
            project={project}
            route={inProject.route}
            viewing={inProject.viewing}
            savedView={savedView}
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

function useSidebarRoute(user: Me) {
  const { orgSlug: routeOrgSlug, slug } = useParams({ strict: false })
  const orgSlug = routeOrgSlug ?? user.activeOrgSlug
  const pathname = useLocation({ select: (location) => location.pathname })
  const sprint = useSearch({ strict: false, select: (search) => search.sprint })
  const docsProject = useSearch({
    strict: false,
    select: (search) => search.project
  })
  const savedView = useSearch({
    strict: false,
    select: (search) => search.savedView
  })
  const inSettings = useMatches({
    select: (matches) => isSettingsPath(matches.at(-1)?.pathname ?? "")
  })
  const inInstance = isInstancePath(pathname)
  const backHref = useBackHref()

  // In settings the rail switches projects: the one the settings show is
  // lit, and every tile opens its own project's settings.
  const { project: settingsProject, projects } = useScopedProject(
    orgSlug,
    slug ?? null
  )
  const scope = settingsScope(
    sidebarScope(pathname, orgSlug, {
      sprint,
      project: projects.find(({ slug: each }) => each === docsProject)?.slug
    }),
    inSettings,
    settingsProject
  )
  const inProject = SidebarScope.$is("project")(scope) ? scope : null
  const project =
    inProject === null
      ? undefined
      : projects.find((candidate) => candidate.slug === inProject.slug)
  const inDocs = SidebarScope.$is("docs")(scope) ? scope : null
  const panelKey = inInstance
    ? INSTANCE_PANEL
    : inSettings
      ? SETTINGS_PANEL
      : inDocs !== null
        ? DOCS_PANEL
        : (project?.slug ?? DASHBOARD_PANEL)
  return {
    orgSlug,
    slug,
    inSettings,
    inInstance,
    backHref,
    settingsProject,
    projects,
    scope,
    inProject,
    project,
    inDocs,
    panelKey,
    savedView: savedView ?? null
  }
}

const isPanelPath = (pathname: string) =>
  isSettingsPath(pathname) || isInstancePath(pathname)

function useBackHref() {
  const router = useRouter()
  const [backHref, setBackHref] = useState<string | null>(null)
  useEffect(
    () =>
      router.subscribe("onBeforeNavigate", ({ fromLocation, toLocation }) => {
        if (
          fromLocation !== undefined &&
          !isPanelPath(fromLocation.pathname) &&
          isPanelPath(toLocation.pathname)
        )
          setBackHref(fromLocation.href)
      }),
    [router]
  )
  return backHref
}
