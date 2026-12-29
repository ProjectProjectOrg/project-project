import { useAtomValue } from "@effect/atom-react"
import type { Me, Project } from "@pp/shared"
import { FileText, LayoutDashboard, Plus, Search } from "@pp/ui/icons"
import { KbdShortcut } from "@pp/ui/kbd"
import { Logo } from "@pp/ui/logo"
import { projectIconRadius } from "@pp/ui/project-icon"
import {
  SidebarRail,
  SidebarRailItem,
  SidebarRailSeparator
} from "@pp/ui/sidebar"
import { Link, useParams } from "@tanstack/react-router"
import * as AsyncResult from "effect/reactivity/AsyncResult"

import { AccountMenu } from "@/components/shell/sidebar/AccountMenu"
import {
  PROJECT_PAGE_PATHS,
  SidebarScope
} from "@/components/shell/sidebar/sidebarRoute"
import { useOpenCommandMenu } from "@/features/command-menu/hooks/useOpenCommandMenu"
import {
  inboxCountRequest,
  unreadInboxCount
} from "@/features/inbox/atoms/inbox"
import { useInboxCountPolling } from "@/features/inbox/hooks/useInboxPolling"
import { WhatsNewRailItem } from "@/features/instance/components/WhatsNewRailItem"
import { OrgSwitcher } from "@/features/organizations/components/OrgSwitcher"
import { ProjectIconTile } from "@/features/projects/components/ProjectIconTile"
import { PROJECT_SETTINGS_SECTIONS } from "@/features/projects/lib/projectSettingsSections"
import { useOrgActor } from "@/hooks/useActor"
import { keyLabels } from "@/lib/keyLabels"
import { m } from "@/paraglide/messages"

export function AppRail({
  user,
  orgSlug,
  scope,
  projects
}: Readonly<{
  user: Me
  orgSlug: string | null
  scope: SidebarScope
  projects: ReadonlyArray<Project>
}>) {
  return (
    <SidebarRail
      label={m.chrome_sidebar_rail_label()}
      top={
        <OrgSwitcher
          trigger={
            <SidebarRailItem label={m.org_switcher_trigger_aria_label()}>
              <Logo className="size-5.5" />
            </SidebarRailItem>
          }
        />
      }
      bottom={
        <>
          <WhatsNewRailItem active={SidebarScope.$is("changelog")(scope)} />
          {orgSlug === null ? null : <SearchItem orgSlug={orgSlug} />}
          <AccountMenu user={user} orgSlug={orgSlug} />
        </>
      }
    >
      <DashboardItem
        orgSlug={orgSlug}
        active={SidebarScope.$is("dashboard")(scope)}
      />
      {orgSlug === null ? null : (
        <>
          <SidebarRailItem
            label={m.project_docs_title()}
            active={SidebarScope.$is("docs")(scope)}
            render={<Link to="/orgs/$orgSlug/docs" params={{ orgSlug }} />}
          >
            <FileText className="size-[18px]" />
          </SidebarRailItem>
          {projects.length > 0 ? <SidebarRailSeparator /> : null}
          {projects.map((project) => (
            <ProjectTile
              key={project.slug}
              orgSlug={orgSlug}
              project={project}
              scope={scope}
            />
          ))}
          <NewProjectItem orgSlug={orgSlug} />
        </>
      )}
    </SidebarRail>
  )
}

// The rail tile's side in px (ProjectIconTile's "rail" size).
const RAIL_TILE = 34

function ProjectTile({
  orgSlug,
  project,
  scope
}: Readonly<{ orgSlug: string; project: Project; scope: SidebarScope }>) {
  const params = { orgSlug, slug: project.slug }
  const inProject = SidebarScope.$is("project")(scope) ? scope : null
  // The open project's tile goes home; others keep the page you're on. Org
  // settings light a remembered project without opening it, so its tile
  // keeps opening settings like the rest.
  const openSlug = useParams({ strict: false, select: (p) => p.slug })
  const open =
    inProject?.slug === project.slug &&
    (openSlug === project.slug || inProject.route.page !== "settings")
  const route = open ? null : (inProject?.route ?? null)
  const settingsSection =
    route?.page === "settings"
      ? PROJECT_SETTINGS_SECTIONS.find((section) => section.key === route.sub)
      : undefined
  return (
    <SidebarRailItem
      label={project.name}
      tone={project.color}
      active={inProject?.slug === project.slug}
      // The item takes the tile's own shape, so the tile looks the same
      // here as everywhere else.
      shape="tile"
      style={{ borderRadius: projectIconRadius(RAIL_TILE) }}
      render={
        settingsSection === undefined ? (
          <Link
            activeOptions={{ exact: true, includeSearch: false }}
            to={
              route === null
                ? "/orgs/$orgSlug/projects/$slug"
                : PROJECT_PAGE_PATHS[route.page]
            }
            params={params}
          />
        ) : (
          <Link
            activeOptions={{ exact: true, includeSearch: false }}
            to={`/settings/orgs/$orgSlug/projects/$slug/${settingsSection.key}`}
            params={params}
          />
        )
      }
    >
      <ProjectIconTile
        orgSlug={orgSlug}
        icon={project.icon}
        iconImage={project.iconImage}
        color={project.color}
        tone={project.tone}
        colors={project.colors}
        size="rail"
        seed={project.slug}
      />
    </SidebarRailItem>
  )
}

function DashboardItem({
  orgSlug,
  active
}: Readonly<{ orgSlug: string | null; active: boolean }>) {
  if (orgSlug === null)
    return (
      <SidebarRailItem
        label={m.chrome_sidebar_dashboard()}
        active={active}
        render={
          <Link activeOptions={{ exact: true, includeSearch: false }} to="/" />
        }
      >
        <LayoutDashboard />
      </SidebarRailItem>
    )
  return <OrgDashboardItem orgSlug={orgSlug} active={active} />
}

function OrgDashboardItem({
  orgSlug,
  active
}: Readonly<{ orgSlug: string; active: boolean }>) {
  useInboxCountPolling(orgSlug)
  const result = useAtomValue(unreadInboxCount(inboxCountRequest(orgSlug)))
  const unread = !active && AsyncResult.isSuccess(result) && result.value > 0
  return (
    <SidebarRailItem
      label={
        unread
          ? m.chrome_sidebar_dashboard_unread()
          : m.chrome_sidebar_dashboard()
      }
      tooltip={m.chrome_sidebar_dashboard()}
      active={active}
      render={<Link to="/orgs/$orgSlug/inbox" params={{ orgSlug }} />}
    >
      <span className="relative grid place-items-center">
        <LayoutDashboard className="size-[18px]" />
        {unread ? (
          <span
            aria-hidden
            className="absolute -top-0.5 -right-0.5 size-[7px] rounded-full bg-foreground ring-2 ring-background"
          />
        ) : null}
      </span>
    </SidebarRailItem>
  )
}

function NewProjectItem({ orgSlug }: Readonly<{ orgSlug: string }>) {
  const open = useOpenCommandMenu(orgSlug)
  if (!useOrgActor(orgSlug).call("projects", "create")) return null
  return (
    <SidebarRailItem
      label={m.chrome_sidebar_new_project()}
      onClick={() => open("createProject")}
    >
      <Plus />
    </SidebarRailItem>
  )
}

function SearchItem({ orgSlug }: Readonly<{ orgSlug: string }>) {
  const open = useOpenCommandMenu(orgSlug)
  return (
    <SidebarRailItem
      label={m.chrome_sidebar_search()}
      tooltip={
        <span className="flex items-center gap-2">
          {m.chrome_sidebar_search()}
          <KbdShortcut size="sm" keys="mod+k" keyLabels={keyLabels()} />
        </span>
      }
      onClick={() => open()}
    >
      <Search />
    </SidebarRailItem>
  )
}
