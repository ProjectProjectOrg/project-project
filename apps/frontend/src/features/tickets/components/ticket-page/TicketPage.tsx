import { useAtomSet, useAtomValue } from "@effect/atom-react"
import { TicketPolicy } from "@pp/access/policies"
import { finishedStatusSlugs, isEpic } from "@pp/shared"
import type {
  GithubConnection,
  Member,
  TicketDetail,
  TicketId
} from "@pp/shared"
import { Markdown } from "@pp/ui/editor/markdown"
import { Archive } from "@pp/ui/icons"
import { useNavigate } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import { use, type ComponentProps, type ReactNode } from "react"

import { TicketAgents } from "@/features/agents/components/TicketAgents"
import { TicketTimeSection } from "@/features/everhour/components/TicketTimePanel"
import { TicketGitPanel } from "@/features/github/components/ticket-git/TicketGit"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import { useFinishedStatuses } from "@/features/projects/hooks/useFinishedStatuses"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { TagEditor } from "@/features/tags/components/TagEditor"
import {
  archiveTicket,
  ticketBodyDraft,
  ticketRequest,
  unarchiveTicket,
  updateTicketDetail
} from "@/features/tickets/atoms/ticketDetail"
import { ArchiveTicketControl } from "@/features/tickets/components/ticket-list/ArchiveControl"
import { AssigneePicker } from "@/features/tickets/components/ticket-list/AssigneeField"
import { DueField } from "@/features/tickets/components/ticket-list/DueField"
import { EstimateBadgeTrigger } from "@/features/tickets/components/ticket-list/EstimateField"
import { PriorityBadgeTrigger } from "@/features/tickets/components/ticket-list/PriorityField"
import { SprintBadgeTrigger } from "@/features/tickets/components/ticket-list/SprintField"
import { StatusSelect } from "@/features/tickets/components/ticket-list/StatusField"
import { TypeBadgeTrigger } from "@/features/tickets/components/ticket-list/TypeField"
import { TicketRelationRows } from "@/features/tickets/components/ticket-marks/TicketRelationRows"
import {
  TicketContextMenu,
  TicketMenuButton
} from "@/features/tickets/components/ticket-menu/TicketMenu"
import { DescriptionField } from "@/features/tickets/components/ticket-page/DescriptionField"
import { DueHistory } from "@/features/tickets/components/ticket-page/DueHistory"
import { EpicField } from "@/features/tickets/components/ticket-page/EpicField"
import { FlagNote } from "@/features/tickets/components/ticket-page/FlagNote"
import { MetaRow } from "@/features/tickets/components/ticket-page/MetaRow"
import { SplitResultBanner } from "@/features/tickets/components/ticket-page/SplitResultBanner"
import { SubTicketOf } from "@/features/tickets/components/ticket-page/SubTicketOf"
import { TemplateSwapNote } from "@/features/tickets/components/ticket-page/TemplateSwapNote"
import { TicketBackButton } from "@/features/tickets/components/ticket-page/TicketBackButton"
import { TicketDesignLinks } from "@/features/tickets/components/ticket-page/TicketDesignLinks"
import { TicketDiscussion } from "@/features/tickets/components/ticket-page/TicketDiscussion"
import { TicketLayoutContext } from "@/features/tickets/components/ticket-page/ticketLayout"
import { TicketPageHeader } from "@/features/tickets/components/ticket-page/TicketPageHeader"
import { TicketPageShell } from "@/features/tickets/components/ticket-page/TicketPageShell"
import { TicketPaneTitle } from "@/features/tickets/components/ticket-page/TicketPaneTitle"
import { useTemplateSwap } from "@/features/tickets/components/ticket-page/useTemplateSwap"
import { useEstimationMode } from "@/features/tickets/hooks/useEstimationMode"
import { openBlockers } from "@/features/tickets/lib/relationGroups"
import { ticketHierarchy } from "@/features/tickets/lib/ticketHierarchy"
import type { TicketPageSource } from "@/features/tickets/lib/ticketSearch"
import { useProjectActor } from "@/hooks/useActor"
import { useWide } from "@/hooks/useWide"
import { m } from "@/paraglide/messages"

const NO_SPLIT_RESULTS: ReadonlyArray<TicketId> = []

type DraftMenuProps<P> = Omit<P, "template" | "ticket"> &
  Readonly<{ ticket: TicketDetail }>

function useDraftTemplate(ticket: TicketDetail) {
  const { orgSlug, slug } = useProjectRoute()
  const bodyDraft = useAtomValue(
    ticketBodyDraft(ticketRequest(orgSlug, slug, ticket.id))
  )
  return { ticket, body: bodyDraft ?? ticket.body }
}

function DraftTicketContextMenu(
  props: DraftMenuProps<ComponentProps<typeof TicketContextMenu>>
) {
  return (
    <TicketContextMenu {...props} template={useDraftTemplate(props.ticket)} />
  )
}

function DraftTicketMenuButton(
  props: DraftMenuProps<ComponentProps<typeof TicketMenuButton>>
) {
  return (
    <TicketMenuButton {...props} template={useDraftTemplate(props.ticket)} />
  )
}

export function TicketPage({
  ticket,
  members,
  github,
  autoFocusBody = false,
  splitInto = NO_SPLIT_RESULTS,
  from,
  stepper,
  intro
}: {
  ticket: TicketDetail
  members: ReadonlyArray<Member>
  github: GithubConnection | null
  autoFocusBody?: boolean
  splitInto?: ReadonlyArray<TicketId>
  from?: TicketPageSource
  stepper: ReactNode
  intro: ReactNode
}) {
  const { orgSlug, slug } = useProjectRoute()
  const pane = use(TicketLayoutContext) === "pane"
  const propertiesUnderTitle = !useWide() || pane
  const req = ticketRequest(orgSlug, slug, ticket.id)
  const updateTicket = useAtomSet(updateTicketDetail(req))
  const patchTicket = useAtomSet(updateTicketDetail(req), {
    mode: "promiseExit"
  })
  const actor = useProjectActor()
  const estimation = useEstimationMode()
  const canEdit = TicketPolicy.canChange(actor, { content: true })
  const finished = useFinishedStatuses()
  const hierarchy = ticketHierarchy(ticket)
  const blocked = useBlockedTicket(orgSlug, slug, ticket)
  const navigate = useNavigate()
  const goToProject = () =>
    void navigate({
      to: "/orgs/$orgSlug/projects/$slug",
      params: { orgSlug, slug }
    })
  const {
    descriptionRef,
    onTypePatch,
    note: swapNote,
    undo: undoSwap
  } = useTemplateSwap(ticket.type, patchTicket)

  const properties = (
    <>
      <span data-ticket-field="status" className="contents">
        <StatusSelect
          value={ticket.status}
          onChange={(status) => updateTicket({ status })}
          disabled={!canEdit}
          blocked={blocked}
          showLabel
        />
      </span>
      <span data-ticket-field="type" className="contents">
        <TypeBadgeTrigger ticket={ticket} onPatch={onTypePatch} />
      </span>
      <span data-ticket-field="priority" className="contents">
        <PriorityBadgeTrigger ticket={ticket} onPatch={updateTicket} />
      </span>
      <span data-ticket-field="assignee" className="contents">
        <AssigneePicker
          ticket={ticket}
          members={members}
          onPatch={updateTicket}
        />
      </span>
    </>
  )

  return (
    <TicketPageShell
      back={
        pane ? (
          <TicketPaneTitle ticketId={ticket.id} />
        ) : (
          <TicketBackButton from={from} />
        )
      }
      aside={
        <DraftTicketContextMenu
          ticket={ticket}
          members={members}
          onPatch={updateTicket}
          onDeleted={goToProject}
        >
          <aside
            data-ticket-page={ticket.id}
            className={
              pane
                ? "min-w-0 @3xl/ticket:col-start-2"
                : "min-w-0 lg:min-h-[calc(100dvh-8rem)]"
            }
          >
            <div
              className={
                pane
                  ? "flex min-w-0 flex-col gap-5 px-2 @3xl/ticket:sticky @3xl/ticket:top-14 @3xl/ticket:pl-5"
                  : "flex min-w-0 flex-col gap-5 px-2 lg:sticky lg:top-6 lg:max-h-[calc(100vh-8rem)] lg:[scrollbar-gutter:stable] lg:overflow-y-auto lg:pt-3 lg:pr-1 lg:pb-1 lg:pl-5"
              }
            >
              <fieldset disabled={!canEdit} className="contents">
                {propertiesUnderTitle ? null : (
                  <MetaRow
                    inset="control"
                    label={m.tickets_page_group_properties()}
                  >
                    {properties}
                  </MetaRow>
                )}
                <MetaRow label={m.tickets_page_group_time()}>
                  {estimation !== "off" && (
                    <div className="-ml-2.5 [&_[data-slot=button]]:h-7">
                      <span data-ticket-field="estimate" className="contents">
                        <EstimateBadgeTrigger
                          ticket={ticket}
                          mode={estimation}
                          onPatch={updateTicket}
                        />
                      </span>
                    </div>
                  )}
                  {actor.call("everhour", "ticketTime") && (
                    <TicketTimeSection ticket={ticket} />
                  )}
                </MetaRow>
                <MetaRow inset="control" label={m.tickets_page_meta_tags()}>
                  <TagEditor
                    ticket={ticket}
                    canManageTags={actor.call("tags", "create")}
                  />
                </MetaRow>
                <MetaRow
                  inset="control"
                  label={m.tickets_page_group_planning()}
                >
                  <span data-ticket-field="due" className="contents">
                    <DueField
                      ticket={ticket}
                      finished={finished}
                      editable={TicketPolicy.canChange(actor, { due: true })}
                      onChange={updateTicket}
                    />
                    <DueHistory history={ticket.dueHistory} members={members} />
                  </span>
                  {!isEpic(ticket) && (
                    <span data-ticket-field="sprint" className="contents">
                      <SprintBadgeTrigger ticketId={ticket.id} />
                    </span>
                  )}
                  {!isEpic(ticket) && hierarchy.subTicketOf === null && (
                    <span data-ticket-field="epic" className="contents">
                      <EpicField
                        ticket={ticket}
                        editable={canEdit}
                        onPatch={updateTicket}
                      />
                    </span>
                  )}
                </MetaRow>
                <TicketRelationRows
                  ticketId={ticket.id}
                  relations={ticket.relations}
                  members={members}
                  editable={canEdit}
                />
              </fieldset>
              {github && (
                <MetaRow inset="control" label={m.tickets_page_meta_git()}>
                  <TicketGitPanel
                    ticket={ticket}
                    github={github}
                    branchTemplate={null}
                    variant="ghost"
                  />
                </MetaRow>
              )}
              <TicketAgents
                ticketId={ticket.id}
                archived={ticket.archivedAt !== null}
              />
              <TicketDesignLinks ticket={ticket} />
            </div>
          </aside>
        </DraftTicketContextMenu>
      }
      actions={
        <>
          {stepper}
          {actor.call("tickets", "archive") && (
            <TicketArchive ticket={ticket} />
          )}
          <DraftTicketMenuButton
            ticket={ticket}
            members={members}
            onPatch={updateTicket}
            onDeleted={goToProject}
          />
        </>
      }
      header={
        <>
          {intro}
          {ticket.archivedAt !== null && (
            <p className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-caption text-muted-foreground">
              <Archive className="size-3.5 shrink-0" strokeWidth={1.75} />
              {m.tickets_archived_banner()}
            </p>
          )}
        </>
      }
    >
      {splitInto.length > 0 && <SplitResultBanner created={splitInto} />}

      <main className="flex min-w-0 flex-col gap-6 sm:ml-(--ticket-rail-inset)">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 sm:-ml-(--ticket-rail-inset)">
            <TicketPageHeader
              ticket={ticket}
              readOnly={!canEdit}
              onTitleEnter={() => descriptionRef.current?.focus()}
              meta={<SubTicketOf ticket={ticket} from={from} />}
            />
            {propertiesUnderTitle && (
              <fieldset
                disabled={!canEdit}
                className="-my-1.5 -ml-0.5 flex flex-wrap gap-1 [&_[data-slot=button]]:h-7"
              >
                {properties}
              </fieldset>
            )}
          </div>
          {ticket.flag !== null && (
            <FlagNote
              flag={ticket.flag}
              members={members}
              onRemove={canEdit ? () => updateTicket({ flag: null }) : null}
            />
          )}
          {swapNote !== null && (
            <TemplateSwapNote name={swapNote.name} onUndo={undoSwap} />
          )}
          {canEdit ? (
            <DescriptionField
              key={ticket.id}
              ref={descriptionRef}
              ticket={ticket}
              members={members}
              autoFocus={autoFocusBody}
              onStartType={(type) => onTypePatch({ type })}
            />
          ) : (
            <div data-block-rail-inset className="px-3 py-2">
              <Markdown figmaTarget={{ orgSlug, slug, ticketId: ticket.id }}>
                {ticket.body}
              </Markdown>
            </div>
          )}
        </div>

        <TicketDiscussion
          ticket={ticket}
          members={members}
          editable={canEdit}
          holdsChildren={hierarchy.holdsChildren}
        />
      </main>
    </TicketPageShell>
  )
}

function TicketArchive({ ticket }: Readonly<{ ticket: TicketDetail }>) {
  const { orgSlug, slug } = useProjectRoute()
  const req = ticketRequest(orgSlug, slug, ticket.id)
  const archiveTicketSet = useAtomSet(archiveTicket(req), {
    mode: "promiseExit"
  })
  const archiveState = useAtomValue(archiveTicket(req))
  const unarchiveTicketSet = useAtomSet(unarchiveTicket(req))
  const unarchiveState = useAtomValue(unarchiveTicket(req))
  return (
    <ArchiveTicketControl
      ticket={ticket}
      archived={ticket.archivedAt !== null}
      onArchive={archiveTicketSet}
      onUnarchive={unarchiveTicketSet}
      waiting={
        ticket.archivedAt !== null
          ? unarchiveState.waiting
          : archiveState.waiting
      }
      failed={
        ticket.archivedAt !== null
          ? Result.isFailure(unarchiveState)
          : Result.isFailure(archiveState)
      }
    />
  )
}

function useBlockedTicket(orgSlug: string, slug: string, ticket: TicketDetail) {
  const statuses = useAtomValue(statusesFor(statusesRequest(orgSlug, slug)))
  return (
    openBlockers(
      ticket.relations,
      new Set(
        finishedStatusSlugs(Result.isSuccess(statuses) ? statuses.value : [])
      )
    ).length > 0
  )
}
