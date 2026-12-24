import { useAtomRefresh, useAtomValue } from "@effect/atom-react"
import { TicketPolicy } from "@pp/access/policies"
import {
  TicketId,
  type TicketDescriptionRevision,
  type TicketDetail
} from "@pp/shared"
import { LibraryContext } from "@pp/ui/editor/blocks/block-chrome"
import { MentionScopeProvider } from "@pp/ui/editor/mentions/scope"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from "@pp/ui/empty"
import { History } from "@pp/ui/icons"
import { getRouteApi, useNavigate } from "@tanstack/react-router"
import * as Match from "effect/Match"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import { useState } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { BackButton } from "@/components/shell/BackButton"
import { ErrorPage } from "@/components/shell/ErrorPage"
import { NotFoundPage } from "@/components/shell/NotFoundPage"
import { PageFill } from "@/components/shell/Page"
import { ReadFailure } from "@/components/shell/ReadFailure"
import {
  projectLibraryFor,
  projectLibraryRequest
} from "@/features/library/atoms/library"
import { useProject } from "@/features/projects/hooks/useProject"
import {
  descriptionHistoryRequest,
  descriptionHistorySettling,
  ticketDescriptionHistory,
  type DescriptionHistoryRequest
} from "@/features/tickets/atoms/ticketDescriptionHistory"
import {
  ticketDetail,
  ticketRequest
} from "@/features/tickets/atoms/ticketDetail"
import { useSettledOnce } from "@/features/tickets/hooks/useSettledOnce"
import { descriptionVersions } from "@/features/tickets/lib/descriptionHistoryVersions"
import { useProjectActor } from "@/hooks/useActor"
import { m } from "@/paraglide/messages"

import { RevisionPane, UnavailablePane } from "./VersionPane"
import { VersionRail } from "./VersionRail"

const routeApi = getRouteApi(
  "/_authed/orgs/$orgSlug/projects/$slug/tickets/$id_/history"
)

const decodeTicketId = Schema.decodeUnknownSync(TicketId)

export function TicketDescriptionHistoryPage() {
  const { orgSlug, slug, id } = routeApi.useParams()
  const { revision } = routeApi.useSearch()
  const ticketId = decodeTicketId(id)
  const navigate = useNavigate()
  const req = ticketRequest(orgSlug, slug, ticketId)
  const result = useAtomValue(ticketDetail(req))
  const refreshTicket = useAtomRefresh(ticketDetail(req))
  const project = useProject()
  const library = useAtomValue(
    projectLibraryFor(projectLibraryRequest(orgSlug, slug))
  )
  const returnToTicket = () => {
    void navigate({
      to: "/orgs/$orgSlug/projects/$slug/tickets/$id",
      params: { orgSlug, slug, id: ticketId },
      replace: true
    })
  }
  return AsyncResult.matchWithError(result, {
    onInitial: () => (
      <PageFill>
        <HistoryHeader
          orgSlug={orgSlug}
          slug={slug}
          ticketId={ticketId}
          title={null}
        />
        <div className="mt-3 grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_auto] border-t border-border lg:grid-cols-[minmax(0,1fr)_17rem] lg:grid-rows-1">
          <PageSkeleton />
        </div>
      </PageFill>
    ),
    onError: (error) =>
      Match.value(error).pipe(
        Match.tag("NotFound", () => (
          <NotFoundPage
            contained
            title={m.tickets_not_found_title()}
            body={m.tickets_not_found_body()}
          />
        )),
        Match.orElse((failure) => (
          <ErrorPage contained error={failure} reset={refreshTicket} />
        ))
      ),
    onDefect: (defect) => (
      <ErrorPage contained error={defect} reset={refreshTicket} />
    ),
    onSuccess: ({ value: ticket }) => (
      <LibraryContext
        value={AsyncResult.isSuccess(library) ? library.value : null}
      >
        <MentionScopeProvider
          scope={{ orgSlug, slug, members: project.members }}
        >
          <PageFill>
            <HistoryHeader
              orgSlug={orgSlug}
              slug={slug}
              ticketId={ticket.id}
              title={ticket.title}
            />
            <div className="mt-3 grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_auto] border-t border-border lg:grid-cols-[minmax(0,1fr)_17rem] lg:grid-rows-1">
              <TicketHistoryBody
                orgSlug={orgSlug}
                slug={slug}
                ticket={ticket}
                initialRevision={revision}
                onRestored={returnToTicket}
              />
            </div>
          </PageFill>
        </MentionScopeProvider>
      </LibraryContext>
    )
  })
}

function HistoryHeader({
  orgSlug,
  slug,
  ticketId,
  title
}: Readonly<{
  orgSlug: string
  slug: string
  ticketId: TicketId
  title: string | null
}>) {
  return (
    <header className="flex shrink-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <BackButton
          fallback={{
            to: "/orgs/$orgSlug/projects/$slug/tickets/$id",
            params: { orgSlug, slug, id: ticketId }
          }}
        />
      </div>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="shrink-0 text-subtitle font-semibold text-muted-foreground tabular-nums">
          {ticketId}
        </span>
        {title !== null && (
          <h1 className="min-w-0 text-title font-semibold text-foreground max-sm:wrap-anywhere sm:truncate">
            {title}
          </h1>
        )}
        <span className="inline-flex shrink-0 items-center rounded-full bg-muted px-2 py-0.5 text-micro text-muted-foreground">
          {m.tickets_history_eyebrow()}
        </span>
      </div>
    </header>
  )
}

function TicketHistoryBody({
  orgSlug,
  slug,
  ticket,
  initialRevision,
  onRestored
}: Readonly<{
  orgSlug: string
  slug: string
  ticket: TicketDetail
  initialRevision?: string
  onRestored: () => void
}>) {
  const req = descriptionHistoryRequest(orgSlug, slug, ticket.id)
  const result = useAtomValue(ticketDescriptionHistory(req))
  const refresh = useAtomRefresh(ticketDescriptionHistory(req))
  const settled = useSettledOnce(
    ticket.id,
    !useAtomValue(descriptionHistorySettling(req))
  )
  return (
    <AsyncView
      result={result}
      onInitial={() => <PageSkeleton />}
      onFailure={(failure) => (
        <ReadFailure
          failure={failure}
          onRetry={refresh}
          className="self-start p-4 lg:col-span-2"
        />
      )}
      onSuccess={({ value }) =>
        !settled ? (
          <PageSkeleton />
        ) : value.items.length === 0 ? (
          <Empty
            intensity="subtle"
            animated={false}
            className="row-span-2 mt-4 lg:col-span-2 lg:row-span-1"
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
            initialRevision={initialRevision}
            onRestored={onRestored}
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
  initialRevision,
  onRestored
}: Readonly<{
  req: DescriptionHistoryRequest
  ticket: TicketDetail
  items: ReadonlyArray<TicketDescriptionRevision>
  initialRevision?: string
  onRestored: () => void
}>) {
  const versions = descriptionVersions(items, ticket)
  const [selectedKey, setSelectedKey] = useState<string | null>(() =>
    initialRevision === undefined ? null : `${initialRevision}:to`
  )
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
          onRestored={onRestored}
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

function PageSkeleton() {
  return (
    <>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 pt-5 pr-7 pl-12">
        <div className="h-6 w-40 skeleton rounded-full bg-muted/60" />
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="h-5 skeleton rounded bg-muted/60" />
        ))}
      </div>
      <div className="hidden flex-col gap-1.5 border-l border-border p-2 lg:flex">
        {[0, 1, 2].map((row) => (
          <div key={row} className="h-12 skeleton rounded-lg bg-muted/60" />
        ))}
      </div>
    </>
  )
}
