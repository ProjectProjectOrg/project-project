import { useAtomValue } from "@effect/atom-react"
import type { Me } from "@pp/shared"
import { trackScrolling } from "@pp/ui/lib/scrolling"
import { ScrollArea } from "@pp/ui/scroll-area"
import {
  Navigate,
  Outlet,
  useLocation,
  useParams
} from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import { m as motion } from "motion/react"
import { useState } from "react"

import { Breadcrumbs } from "@/components/shell/Breadcrumbs"
import { ErrorPage } from "@/components/shell/ErrorPage"
import { LoaderOverlay } from "@/components/shell/LoaderOverlay"
import { MobileNav } from "@/components/shell/MobileNav"
import { MobileSearchButton } from "@/components/shell/MobileSearchButton"
import { Sidebar } from "@/components/shell/sidebar/Sidebar"
import { me } from "@/features/auth/atoms/auth"
import { authedRouteRedirect } from "@/features/auth/lib/authRedirect"
import { CommandMenuHost } from "@/features/command-menu/components/CommandMenuHost"
import { usePreloadRouteCode } from "@/hooks/usePreloadRouteCode"
import { useWide } from "@/hooks/useWide"
import { deferredComponent } from "@/lib/deferredComponent"
import { PageBackdropContext } from "@/lib/pageBackdrop"

const { Component: RunningTimerIndicator } = deferredComponent(() =>
  import("@/features/everhour/components/RunningTimerIndicator").then(
    (module) => module.RunningTimerIndicator
  )
)

export function AuthedLayout() {
  const viewer = useAtomValue(me())
  const pathname = useLocation({ select: (location) => location.pathname })
  const { orgSlug } = useParams({ strict: false })

  return Result.matchWithError(viewer, {
    onInitial: () => <LoaderOverlay active />,
    onError: () => <Navigate to="/login" replace />,
    onDefect: (defect) => <ErrorPage error={defect} />,
    onSuccess: ({ value }) => {
      const redirect = authedRouteRedirect(pathname, value.activeOrgSlug)
      if (redirect?.to === "/welcome") {
        return <Navigate to="/welcome" replace />
      }
      if (redirect) {
        return <Navigate to="/orgs/$orgSlug" params={redirect.params} replace />
      }
      return (
        <Shell
          key={orgSlug ?? value.activeOrgSlug}
          user={{ ...value, activeOrgSlug: orgSlug ?? value.activeOrgSlug }}
        />
      )
    }
  })
}

function Shell({ user }: { user: Me }) {
  const [backdrop, setBackdrop] = useState<HTMLDivElement | null>(null)
  const wide = useWide()
  usePreloadRouteCode()
  return (
    <div className="h-full">
      <div className="grid h-full grid-cols-1 grid-rows-[3rem_minmax(0,1fr)] overflow-hidden surface-background lg:grid-cols-[auto_minmax(0,1fr)] lg:grid-rows-1">
        <Sidebar user={user} />
        {wide ? null : <Topbar user={user} />}
        {/* Next to the sidebar the page takes no left margin: the panel's own
            8px inset is the gap, so its rows and card sit as far from the
            page as from the rail. */}
        <main className="flex min-h-0 overflow-hidden lg:py-2 lg:pr-2">
          <div className="relative isolate flex min-w-0 flex-1 overflow-hidden surface-page lg:rounded-xl">
            <PageBackdropContext value={backdrop}>
              {/* layoutScroll: layout animations inside measure against the
                  page, not the viewport, so the scroll reset on navigation
                  doesn't fly them in from where the page used to be. */}
              <ScrollArea
                className="min-w-0 flex-1"
                insetScrollbar
                opaque
                viewportRender={<motion.div layoutScroll />}
                viewportProps={{ ref: trackScrolling, "data-scroll-root": "" }}
                viewportClassName="relative isolate overscroll-y-none"
                contentClassName="relative flex min-h-full flex-col lg:has-[[data-page-fill]]:h-full"
              >
                <div
                  ref={setBackdrop}
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 top-0 -z-10"
                />
                <div
                  data-scroll-content
                  className="relative flex flex-1 flex-col p-(--page-gutter) pt-3 lg:has-[[data-page-fill]]:min-h-0"
                >
                  {wide ? <PageBar user={user} /> : null}
                  <Outlet />
                </div>
                <div data-scroll-spacer aria-hidden />
              </ScrollArea>
            </PageBackdropContext>
          </div>
        </main>
      </div>
      {user.activeOrgSlug ? (
        <CommandMenuHost orgSlug={user.activeOrgSlug} />
      ) : null}
    </div>
  )
}

function Topbar({ user }: { user: Me }) {
  return (
    <header className="flex items-center gap-2 border-b border-border/60 surface-page px-2">
      <MobileNav user={user} />
      <div className="min-w-0 flex-1">
        <Breadcrumbs />
      </div>
      {user.activeOrgSlug && user.personalEverhour.connected ? (
        <RunningTimerIndicator orgSlug={user.activeOrgSlug} />
      ) : null}
      {user.activeOrgSlug ? (
        <MobileSearchButton orgSlug={user.activeOrgSlug} />
      ) : null}
    </header>
  )
}

// The breadcrumbs, at the top of the page container so they scroll with
// it and sit on its banner.
function PageBar({ user }: { user: Me }) {
  return (
    <div className="mb-3 flex min-h-8 items-center gap-2">
      <div className="min-w-0 flex-1">
        <Breadcrumbs />
      </div>
      {user.activeOrgSlug && user.personalEverhour.connected ? (
        <RunningTimerIndicator orgSlug={user.activeOrgSlug} />
      ) : null}
    </div>
  )
}
