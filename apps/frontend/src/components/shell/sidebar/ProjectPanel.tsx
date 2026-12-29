import { useAtomValue } from "@effect/atom-react"
import type { PinTarget, Project } from "@pp/shared"
import {
  CalendarRange,
  FileText,
  Info,
  ListChecks,
  Settings
} from "@pp/ui/icons"
import { SidebarPanelBody, SidebarRow, SidebarSubRows } from "@pp/ui/sidebar"
import { Link } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"

import {
  projectNavActive,
  type ProjectRoute
} from "@/components/shell/sidebar/sidebarRoute"
import { docSpacesFor, docSpacesRequest } from "@/features/docs/atoms/docs"
import { spaceCount } from "@/features/docs/lib/docSpaces"
import { pinsFor, pinsRequest } from "@/features/pins/atoms/pins"
import { ProjectPins } from "@/features/pins/components/ProjectPins"
import { samePin } from "@/features/pins/lib/pins"
import { projectRequest } from "@/features/projects/atoms/projects"
import { ProjectSetupLine } from "@/features/projects/components/ProjectSetupLine"
import { ProjectContext } from "@/features/projects/hooks/useProject"
import { useActiveSprint } from "@/features/sprints/hooks/useActiveSprint"
import { viewsFor, viewsRequest } from "@/features/views/atoms/views"
import { ProjectViews } from "@/features/views/components/ProjectViews"
import { findSavedView, pinOfSavedView } from "@/features/views/lib/savedViews"
import { m } from "@/paraglide/messages"

export function ProjectPanel({
  orgSlug,
  project,
  route,
  viewing,
  savedView
}: Readonly<{
  orgSlug: string
  project: Project
  route: ProjectRoute
  viewing: PinTarget | null
  savedView: string | null
}>) {
  const slug = project.slug
  const params = { orgSlug, slug }
  const active = useActiveSprint(orgSlug, slug)
  const spaces = useAtomValue(docSpacesFor(docSpacesRequest(orgSlug)))
  const docCount =
    (Result.isSuccess(spaces)
      ? spaceCount(spaces.value, { kind: "project", projectSlug: slug })
      : null) ?? 0
  const activeSprintId = active?.sprint.id ?? null
  const pins = useAtomValue(pinsFor(pinsRequest(orgSlug)))
  const shared = useAtomValue(viewsFor(viewsRequest(orgSlug, slug)))
  const pinList = Result.isSuccess(pins) ? pins.value : []
  const viewingPinned =
    viewing !== null &&
    pinList.some((pin) => samePin(pin, { projectSlug: slug, ...viewing }))
  const openView =
    savedView === null
      ? null
      : findSavedView(
          savedView,
          Result.isSuccess(shared) ? shared.value : [],
          pinList,
          slug
        )
  const viewPin = openView === null ? null : pinOfSavedView(openView)
  const viewPinned =
    viewPin !== null &&
    pinList.some((pin) => samePin(pin, { projectSlug: slug, ...viewPin }))
  // A sprint view's row stands for its sprint page, so no live sprint row.
  const viewingPage =
    viewPin !== null && viewing?._tag === "sprint" ? null : viewing
  const current = projectNavActive(
    route,
    activeSprintId,
    viewingPinned || openView !== null
  )
  return (
    <ProjectContext value={projectRequest(orgSlug, slug)}>
      <ProjectSetupLine />
      <SidebarPanelBody label={project.name}>
        <SidebarRow
          icon={<CalendarRange />}
          label={m.project_detail_tab_sprints()}
          active={current === "sprints"}
          render={
            <Link
              activeOptions={{ exact: true, includeSearch: false }}
              to="/orgs/$orgSlug/projects/$slug/sprints"
              params={params}
            />
          }
        />
        {active === null ? null : (
          <SidebarSubRows>
            <SidebarRow
              label={m.project_detail_tab_sprints_current()}
              meta={active.countdown}
              active={current === "current"}
              render={
                <Link
                  activeOptions={{ exact: true, includeSearch: false }}
                  to="/orgs/$orgSlug/projects/$slug/sprints/current"
                  params={params}
                />
              }
            />
          </SidebarSubRows>
        )}
        <SidebarRow
          icon={<ListChecks />}
          label={m.project_detail_tab_backlog()}
          active={current === "backlog"}
          render={
            <Link
              activeOptions={{ exact: true }}
              to="/orgs/$orgSlug/projects/$slug/backlog"
              params={params}
            />
          }
        />
        <SidebarRow
          icon={<FileText />}
          label={m.project_docs_title()}
          meta={docCount === 0 ? undefined : docCount}
          active={current === "docs"}
          render={
            <Link
              activeOptions={{ exact: true, includeSearch: false }}
              to="/orgs/$orgSlug/projects/$slug/docs"
              params={params}
            />
          }
        />
        <SidebarRow
          icon={<Info />}
          label={m.project_detail_tab_about()}
          active={current === "about"}
          render={
            <Link
              activeOptions={{ exact: true, includeSearch: false }}
              to="/orgs/$orgSlug/projects/$slug/about"
              params={params}
            />
          }
        />
        <SidebarRow
          icon={<Settings />}
          label={m.chrome_sidebar_menu_settings()}
          submenu
          render={
            <Link
              activeOptions={{ exact: true, includeSearch: false }}
              to="/settings/orgs/$orgSlug/projects/$slug"
              params={params}
            />
          }
        />
        <ProjectViews
          activeKey={
            openView?.kind === "shared" && !viewPinned ? openView.ref : null
          }
        />
        <ProjectPins
          orgSlug={orgSlug}
          slug={slug}
          viewing={viewingPage}
          viewingView={viewPin}
        />
      </SidebarPanelBody>
    </ProjectContext>
  )
}
