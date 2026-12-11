import { useAtomValue } from "@effect/atom-react"
import { SidebarPin, type Project, type SharedView } from "@pp/shared"
import { SidebarRowGroup, SidebarSection } from "@pp/ui/sidebar"
import * as Result from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"

import { pinsFor, pinsRequest } from "@/features/pins/atoms/pins"
import { PinTree } from "@/features/pins/components/PinTree"
import { usePinReorder } from "@/features/pins/hooks/usePinReorder"
import {
  predictionOf,
  topPins,
  nestPins,
  pinKey,
  pinsIn,
  ticketLinkOf
} from "@/features/pins/lib/pins"
import { projectRequest } from "@/features/projects/atoms/projects"
import { ProjectContext } from "@/features/projects/hooks/useProject"
import { viewsFor, viewsRequest } from "@/features/views/atoms/views"
import { ViewFailureNote } from "@/features/views/components/ViewRow"
import {
  savedViewOfPin,
  withSharedViews
} from "@/features/views/lib/savedViews"

const noViews: Atom.Atom<
  Result.AsyncResult<ReadonlyArray<SharedView>, unknown>
> = Atom.make(Result.initial())

export function DashboardPins({
  orgSlug,
  projects
}: Readonly<{ orgSlug: string; projects: ReadonlyArray<Project> }>) {
  const result = useAtomValue(pinsFor(pinsRequest(orgSlug)))
  if (!Result.isSuccess(result)) return null
  return projects.map((project) => {
    const pins = pinsIn(result.value, project.slug)
    if (pins.length === 0) return null
    return (
      <ProjectGroup
        key={project.slug}
        orgSlug={orgSlug}
        project={project}
        pins={pins}
      />
    )
  })
}

function ProjectGroup({
  orgSlug,
  project,
  pins
}: Readonly<{
  orgSlug: string
  project: Project
  pins: ReadonlyArray<SidebarPin>
}>) {
  const reorder = usePinReorder(orgSlug, project.slug)
  const shared = useAtomValue(
    pins.some(SidebarPin.isAnyOf(["view"]))
      ? viewsFor(viewsRequest(orgSlug, project.slug))
      : noViews
  )
  const shown = withSharedViews(
    pins,
    Result.isSuccess(shared) ? shared.value : null
  )
  if (shown.length === 0) return null
  const tree = nestPins(
    shown.map((pin) => ({
      key: pinKey(pin),
      target: pin,
      display: predictionOf(pin),
      pin,
      active: false
    })),
    (row) => ticketLinkOf(row.display)
  )
  return (
    <ProjectContext value={projectRequest(orgSlug, project.slug)}>
      <SidebarSection
        label={project.name}
        icon={
          <span
            aria-hidden
            className="size-1.5 shrink-0 rounded-xs"
            style={{ background: project.color }}
          />
        }
      >
        <SidebarRowGroup onReorder={(order) => reorder(topPins(tree), order)}>
          {tree.map((node) => (
            <PinTree
              key={node.row.key}
              orgSlug={orgSlug}
              slug={project.slug}
              node={node}
            />
          ))}
        </SidebarRowGroup>
        {shown.flatMap((pin) => {
          const saved = savedViewOfPin(pin)
          return saved === null
            ? []
            : [<ViewFailureNote key={pinKey(pin)} saved={saved} />]
        })}
      </SidebarSection>
    </ProjectContext>
  )
}
