import { useAtom, useAtomValue } from "@effect/atom-react"
import type { DocId } from "@pp/shared"
import {
  Building2,
  FileText,
  LayoutGrid,
  PinOff,
  UserRound
} from "@pp/ui/icons"
import {
  SidebarNote,
  SidebarPanelBody,
  SidebarRow,
  SidebarRowAction,
  SidebarSection
} from "@pp/ui/sidebar"
import { TextSwap } from "@pp/ui/text-swap"
import { Link } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"

import {
  docSpacesFor,
  docSpacesRequest,
  orgDocFor,
  orgDocRequest
} from "@/features/docs/atoms/docs"
import { DocContextMenu } from "@/features/docs/components/DocContextMenu"
import { DocPinItems } from "@/features/docs/components/DocPinItems"
import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import { docLink } from "@/features/docs/lib/docLink"
import { projectDocCount, spaceCount } from "@/features/docs/lib/docSpaces"
import { placeOfSpace, type DocsPlace } from "@/features/docs/lib/docsPlace"
import {
  pinsFor,
  pinsRequest,
  unpinDocFromSidebar
} from "@/features/pins/atoms/pins"
import { docPins } from "@/features/pins/lib/pins"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

const noDoc: Atom.Atom<Atom.Type<ReturnType<typeof orgDocFor>>> = Atom.make(
  Result.initial()
)

const countMeta = (count: number) =>
  count === 0 ? null : <TextSwap speed="fast">{String(count)}</TextSwap>

export function DocsPanel({
  orgSlug,
  page,
  viewing
}: Readonly<{
  orgSlug: string
  page: DocsPlace | null
  viewing: DocId | null
}>) {
  const spacesResult = useAtomValue(docSpacesFor(docSpacesRequest(orgSlug)))
  const pinsResult = useAtomValue(pinsFor(pinsRequest(orgSlug)))
  const doc = useAtomValue(
    viewing === null ? noDoc : orgDocFor(orgDocRequest(orgSlug, viewing))
  )
  const spaces = Result.isSuccess(spacesResult) ? spacesResult.value : []
  const pins = Result.isSuccess(pinsResult) ? docPins(pinsResult.value) : []
  const personal = spaceCount(spaces, { kind: "personal" })
  const general = spaceCount(spaces, { kind: "general" })
  const viewingPinned = pins.some((pin) => pin.ref === viewing)
  const active =
    viewing !== null && !viewingPinned && Result.isSuccess(doc)
      ? placeOfSpace(doc.value.space)
      : page
  return (
    <SidebarPanelBody label={m.project_docs_title()}>
      <SidebarRow
        icon={<FileText />}
        label={m.project_docs_place_home()}
        active={active === "home"}
        render={
          <Link
            activeOptions={{ exact: true, includeSearch: false }}
            to="/orgs/$orgSlug/docs"
            params={{ orgSlug }}
          />
        }
      />
      {personal === null ? null : (
        <SidebarRow
          icon={<UserRound />}
          label={m.project_docs_place_personal()}
          meta={countMeta(personal)}
          active={active === "personal"}
          render={
            <Link
              activeOptions={{ exact: true, includeSearch: false }}
              to="/orgs/$orgSlug/docs/personal"
              params={{ orgSlug }}
            />
          }
        />
      )}
      {general === null ? null : (
        <SidebarRow
          icon={<Building2 />}
          label={m.project_docs_place_general()}
          meta={countMeta(general)}
          active={active === "general"}
          render={
            <Link
              activeOptions={{ exact: true, includeSearch: false }}
              to="/orgs/$orgSlug/docs/general"
              params={{ orgSlug }}
            />
          }
        />
      )}
      <SidebarRow
        icon={<LayoutGrid />}
        label={m.project_docs_place_projects()}
        meta={countMeta(projectDocCount(spaces))}
        active={active === "projects"}
        render={
          <Link
            activeOptions={{ exact: true, includeSearch: false }}
            to="/orgs/$orgSlug/docs/projects"
            params={{ orgSlug }}
          />
        }
      />
      <SidebarSection label={m.chrome_sidebar_pinned()} count={pins.length}>
        {pins.map((pin) => (
          <PinnedDocRow
            key={pin.ref}
            orgSlug={orgSlug}
            pin={pin}
            active={pin.ref === viewing}
          />
        ))}
        {Result.isSuccess(pinsResult) && pins.length === 0 ? (
          <SidebarNote>{m.project_docs_sidebar_pinned_empty()}</SidebarNote>
        ) : null}
      </SidebarSection>
    </SidebarPanelBody>
  )
}

function PinnedDocRow({
  orgSlug,
  pin,
  active
}: Readonly<{
  orgSlug: string
  pin: ReturnType<typeof docPins>[number]
  active: boolean
}>) {
  const spaceView = useSpaceView(orgSlug)
  const [unpinned, unpin] = useAtom(
    unpinDocFromSidebar({ req: pinsRequest(orgSlug), id: pin.ref })
  )
  const failure = mutationErrorText(unpinned)
  const { title, space } = pin.doc
  return (
    <>
      <DocContextMenu
        items={
          <DocPinItems
            orgSlug={orgSlug}
            id={pin.ref}
            title={title}
            space={space}
          />
        }
      >
        <SidebarRow
          icon={spaceView(space).mark}
          label={title}
          active={active}
          action={
            <SidebarRowAction
              label={m.chrome_sidebar_unpin()}
              onClick={() => unpin()}
            >
              <PinOff />
            </SidebarRowAction>
          }
          render={
            <Link
              activeOptions={{ exact: true, includeSearch: false }}
              {...docLink(orgSlug, pin.ref, null)}
            />
          }
        />
      </DocContextMenu>
      {failure === null ? null : (
        <SidebarNote tone="error">{failure}</SidebarNote>
      )}
    </>
  )
}
