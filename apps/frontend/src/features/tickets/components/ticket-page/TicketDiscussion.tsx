import { isEpic, type Member, type Ticket, type TicketDetail } from "@pp/shared"
import {
  Disclosure,
  DisclosurePanel,
  DisclosureTrigger,
  disclosureTriggerClass
} from "@pp/ui/disclosure"
import { AttachmentAvailabilityProvider } from "@pp/ui/editor/attachments/availability"
import { Plus } from "@pp/ui/icons"
import { ShortcutTooltip } from "@pp/ui/tooltip"
import { useHotkey } from "@tanstack/react-hotkeys"
import { useState } from "react"

import { CommentsSection } from "@/features/comments/components/CommentsSection"
import { useChildTicketCount } from "@/features/tickets/hooks/useChildTicketCount"
import { appHotkeys } from "@/lib/appHotkeys"
import { keyLabels } from "@/lib/keyLabels"
import { m } from "@/paraglide/messages"

import { AddChildTicketButton } from "./AddChildTicketButton"
import { ChildTicketList } from "./ChildTicketList"
import { SubTicketComposer } from "./SubTicketComposer"

type Props = Readonly<{
  ticket: TicketDetail
  members: ReadonlyArray<Member>
  editable: boolean
  holdsChildren: boolean
}>

export function TicketDiscussion({
  ticket,
  members,
  editable,
  holdsChildren
}: Props) {
  return (
    <>
      {holdsChildren && (
        <ChildrenSection
          parent={ticket}
          members={members}
          editable={editable}
        />
      )}
      <AttachmentAvailabilityProvider missing={ticket.missingAttachments}>
        <CommentsSection ticketId={ticket.id} />
      </AttachmentAvailabilityProvider>
    </>
  )
}

function ChildrenSection({
  parent,
  members,
  editable
}: Readonly<{
  parent: Ticket
  members: ReadonlyArray<Member>
  editable: boolean
}>) {
  const count = useChildTicketCount(parent)
  const [open, setOpen] = useState(true)
  const [adding, setAdding] = useState(false)
  const startAdding = () => {
    setOpen(true)
    setAdding(true)
  }
  useHotkey(appHotkeys["tickets.add-sub-ticket"], startAdding, {
    enabled: editable && !adding
  })

  const empty = editable && count === 0
  const showAddShortcut = empty && !adding
  const epic = isEpic(parent)
  const heading = empty
    ? epic
      ? m.tickets_children_add_tickets()
      : m.tickets_children_add_sub_tickets()
    : epic
      ? m.tickets_epic_tickets_heading()
      : m.tickets_sub_tickets_heading()
  const headingButton = empty ? (
    <button
      type="button"
      aria-expanded={adding}
      aria-keyshortcuts={
        showAddShortcut
          ? appHotkeys["tickets.add-sub-ticket"].defaultHotkey
          : undefined
      }
      onClick={() => setAdding((current) => !current)}
      className={disclosureTriggerClass}
    >
      <Plus className="mr-1.5 size-3.5" strokeWidth={1.75} aria-hidden />
      {heading}
    </button>
  ) : (
    <DisclosureTrigger label={heading} count={count} />
  )

  return (
    <Disclosure
      open={empty || open}
      onOpenChange={setOpen}
      render={
        <section className="flex flex-col border-b border-border/60 pb-4" />
      }
    >
      {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- puts the heading's text over the rows' checkboxes, centred 16px boxes in the lead column */}
      <div className="flex items-center gap-1 pl-[calc(var(--list-pad-start)+(var(--list-lead)-1rem)/2)]">
        <h2>
          {showAddShortcut ? (
            <ShortcutTooltip
              hotkey={appHotkeys["tickets.add-sub-ticket"]}
              label={heading}
              keyLabels={keyLabels()}
            >
              {headingButton}
            </ShortcutTooltip>
          ) : (
            headingButton
          )}
        </h2>
        {editable && !empty && (
          <AddChildTicketButton
            parent={parent}
            onCreate={startAdding}
            shortcutEnabled={!adding}
            className="mr-2 ml-auto"
          />
        )}
      </div>
      <DisclosurePanel>
        <div className="flex flex-col pt-2">
          <ChildTicketList
            parent={parent}
            members={members}
            editable={editable}
          />
        </div>
        <Disclosure open={adding}>
          {/* Mounts on open: the composer focuses its title when it mounts. */}
          <DisclosurePanel keepMounted={false}>
            <div className="pt-2">
              <SubTicketComposer
                parent={parent}
                onClose={() => setAdding(false)}
              />
            </div>
          </DisclosurePanel>
        </Disclosure>
      </DisclosurePanel>
    </Disclosure>
  )
}
