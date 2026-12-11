import { Dialog } from "@base-ui/react/dialog"
import { useAtom, useAtomRefresh, useAtomValue } from "@effect/atom-react"
import { TicketPolicy } from "@pp/access/policies"
import type { TicketDescriptionRevision, TicketDetail } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { LibraryContext } from "@pp/ui/editor/blocks/block-chrome"
import { MentionScopeProvider } from "@pp/ui/editor/mentions/scope"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from "@pp/ui/empty"
import { History, X } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { popupSurfaceClass } from "@pp/ui/menu-styles"
import { PopupHotkeyScope } from "@pp/ui/popup-hotkey-scope"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import { useRef, useState } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { ReadFailure } from "@/components/shell/ReadFailure"
import {
  projectLibraryFor,
  projectLibraryRequest
} from "@/features/library/atoms/library"
import {
  project as projectAtom,
  projectRequest
} from "@/features/projects/atoms/projects"
import {
  ProjectContext,
  useProjectRoute
} from "@/features/projects/hooks/useProject"
import {
  descriptionHistoryTarget,
  type DescriptionHistoryTarget
} from "@/features/tickets/atoms/descriptionHistoryTarget"
import {
  descriptionHistoryRequest,
  ticketDescriptionHistory,
  type DescriptionHistoryRequest
} from "@/features/tickets/atoms/ticketDescriptionHistory"
import {
  ticketDetail,
  ticketRequest
} from "@/features/tickets/atoms/ticketDetail"
import { descriptionVersions } from "@/features/tickets/lib/descriptionHistoryVersions"
import { useProjectActor } from "@/hooks/useActor"
import { m } from "@/paraglide/messages"

import { RevisionPane, UnavailablePane } from "./VersionPane"
import { VersionRail } from "./VersionRail"

export function DescriptionHistoryOverlay() {
  const [target, setTarget] = useAtom(descriptionHistoryTarget)
  const [shown, setShown] = useState(target)
  if (target !== null && target !== shown) setShown(target)
  const popupRef = useRef<HTMLDivElement>(null)
  const open = target !== null
  const close = () => setTarget(null)
  const closeSession = (session: DescriptionHistoryTarget) =>
    setTarget((current) => (current === session ? null : current))
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, details) => {
        if (next) return
        if (details.reason === "escape-key" && details.event.defaultPrevented) {
          details.cancel()
          return
        }
        close()
      }}
      onOpenChangeComplete={(next) => {
        if (!next) setShown(null)
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-(--guide-scrim) backdrop-blur-xs data-[closed]:animate-out data-[closed]:fade-out-0 data-[open]:animate-in data-[open]:fade-in-0 motion-reduce:animate-none" />
        <Dialog.Popup
          ref={popupRef}
          initialFocus={() =>
            popupRef.current?.querySelector<HTMLElement>(
              '[data-version-key][aria-pressed="true"]'
            ) ?? popupRef.current
          }
          className={cn(
            popupSurfaceClass,
            "fixed inset-0 m-auto flex h-[min(46rem,calc(100dvh-3rem))] w-[min(64rem,calc(100vw-2rem))] origin-center flex-col overflow-hidden",
            "data-[closed]:animate-out data-[closed]:fade-out-0 data-[closed]:zoom-out-98 data-[open]:animate-in data-[open]:fade-in-0 data-[open]:zoom-in-98 motion-reduce:animate-none"
          )}
        >
          <PopupHotkeyScope open={open}>
            {shown !== null && (
              <ProjectContext value={projectRequest(shown.orgSlug, shown.slug)}>
                <Inspector
                  key={`${shown.orgSlug}/${shown.slug}/${shown.ticketId}`}
                  target={shown}
                  onClose={() => closeSession(shown)}
                />
              </ProjectContext>
            )}
          </PopupHotkeyScope>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Inspector({
  target,
  onClose
}: Readonly<{ target: DescriptionHistoryTarget; onClose: () => void }>) {
  const { orgSlug, slug, ticketId } = target
  const req = ticketRequest(orgSlug, slug, ticketId)
  const result = useAtomValue(ticketDetail(req))
  const refresh = useAtomRefresh(ticketDetail(req))
  const library = useAtomValue(
    projectLibraryFor(projectLibraryRequest(orgSlug, slug))
  )
  const project = useAtomValue(projectAtom(projectRequest(orgSlug, slug)))
  const members = AsyncResult.isSuccess(project)
    ? project.value.members
    : undefined
  return (
    <LibraryContext
      value={AsyncResult.isSuccess(library) ? library.value : null}
    >
      <MentionScopeProvider scope={{ orgSlug, slug, members }}>
        <header className="flex h-12 shrink-0 items-center gap-3 pr-2.5 pl-4">
          <Dialog.Title className="flex min-w-0 items-baseline gap-1.5 text-body">
            <span className="shrink-0 text-muted-foreground">
              {m.tickets_history_heading()}
            </span>
            <span className="shrink-0 font-semibold text-foreground tabular-nums">
              {ticketId}
            </span>
            {AsyncResult.isSuccess(result) && (
              <span className="min-w-0 truncate font-semibold text-foreground">
                {result.value.title}
              </span>
            )}
          </Dialog.Title>
          <Dialog.Close
            render={
              <Button
                type="button"
                variant="ghost"
                size="square-7"
                className="ml-auto"
                aria-label={m.common_close()}
              />
            }
          >
            <X className="size-4" strokeWidth={1.75} />
          </Dialog.Close>
        </header>
        <div className="mx-2.5 mb-2.5 grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_auto] overflow-hidden rounded-xl border border-border surface-page md:grid-cols-[minmax(0,1fr)_16rem] md:grid-rows-1">
          <AsyncView
            result={result}
            onInitial={() => <InspectorSkeleton />}
            onFailure={(failure) => (
              <ReadFailure
                failure={failure}
                onRetry={refresh}
                className="self-start p-4 md:col-span-2"
              />
            )}
            onSuccess={({ value }) => (
              <TicketHistory ticket={value} onClose={onClose} />
            )}
          />
        </div>
      </MentionScopeProvider>
    </LibraryContext>
  )
}

function TicketHistory({
  ticket,
  onClose
}: Readonly<{ ticket: TicketDetail; onClose: () => void }>) {
  const { orgSlug, slug } = useProjectRoute()
  const req = descriptionHistoryRequest(orgSlug, slug, ticket.id)
  const result = useAtomValue(ticketDescriptionHistory(req))
  const refresh = useAtomRefresh(ticketDescriptionHistory(req))
  return (
    <AsyncView
      result={result}
      onInitial={() => <InspectorSkeleton />}
      onFailure={(failure) => (
        <ReadFailure
          failure={failure}
          onRetry={refresh}
          className="self-start p-4 md:col-span-2"
        />
      )}
      onSuccess={({ value }) =>
        value.items.length === 0 ? (
          <Empty
            intensity="subtle"
            animated={false}
            className="row-span-2 m-2 md:col-span-2 md:row-span-1"
          >
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <History strokeWidth={1.75} />
              </EmptyMedia>
              <EmptyTitle>{m.tickets_history_empty_title()}</EmptyTitle>
              <EmptyDescription>
                {m.tickets_history_empty_body()}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Versions
            req={req}
            ticket={ticket}
            items={value.items}
            onClose={onClose}
          />
        )
      }
    />
  )
}

function Versions({
  req,
  ticket,
  items,
  onClose
}: Readonly<{
  req: DescriptionHistoryRequest
  ticket: TicketDetail
  items: ReadonlyArray<TicketDescriptionRevision>
  onClose: () => void
}>) {
  const versions = descriptionVersions(items, ticket)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [highlight, setHighlight] = useState(true)
  const canEdit = TicketPolicy.canChange(useProjectActor(), { content: true })
  const selected =
    versions.find((version) => version.key === selectedKey) ?? versions[0]
  if (selected === undefined) return null
  return (
    <>
      {selected.available ? (
        <RevisionPane
          req={req}
          ticket={ticket}
          version={selected}
          highlight={highlight}
          onHighlight={setHighlight}
          canEdit={canEdit}
          onRestored={onClose}
        />
      ) : (
        <UnavailablePane
          version={selected}
          highlight={highlight}
          onHighlight={setHighlight}
          canEdit={canEdit}
        />
      )}
      <VersionRail
        versions={versions}
        selectedKey={selected.key}
        onSelect={setSelectedKey}
      />
    </>
  )
}

function InspectorSkeleton() {
  return (
    <>
      <div className="flex flex-col gap-3 pt-5 pr-7 pl-12">
        <div className="h-6 w-40 skeleton rounded-full bg-muted/60" />
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="h-5 skeleton rounded bg-muted/60" />
        ))}
      </div>
      <div className="hidden flex-col gap-1.5 border-l border-border p-2 md:flex">
        {[0, 1, 2].map((row) => (
          <div key={row} className="h-12 skeleton rounded-lg bg-muted/60" />
        ))}
      </div>
    </>
  )
}
