import type { TicketListNode } from "@pp/editor-schema/ticket-list-node"
import type { NodeKey } from "lexical"

import { m } from "../messages"
import { useEditorServices, type TicketListView } from "../services"
import { useInAppLink } from "../use-in-app-link"
import { TicketListRow, TicketRows } from "./mention-chip"
import { useAloneOnLine } from "./mention-view"

export const TicketListNodeView = ({ node }: { node: TicketListNode }) => (
  <EditorTicketList nodeKey={node.__key} url={node.__url} />
)

// A backlog link alone on its line shows its tickets; in a sentence, while
// they load, or when the app can't list them, it's the link.
function EditorTicketList({
  nodeKey,
  url
}: Readonly<{ nodeKey: NodeKey; url: string }>) {
  const alone = useAloneOnLine(nodeKey)
  const { TicketList } = useEditorServices()
  const link = (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="lexical-link"
      onMouseDown={(e) => e.preventDefault()}
      contentEditable={false}
    >
      {url}
    </a>
  )
  if (!alone) return link
  return (
    <TicketList url={url}>
      {(list) => (list.kind === "tickets" ? <Tickets list={list} /> : link)}
    </TicketList>
  )
}

function Tickets({
  list
}: Readonly<{ list: Extract<TicketListView, { kind: "tickets" }> }>) {
  const linkRef = useInAppLink()
  return (
    <TicketRows
      footer={
        <a
          href={list.href}
          ref={linkRef}
          onMouseDown={(e) => e.preventDefault()}
          contentEditable={false}
          className="mt-1 block w-fit text-caption text-muted-foreground no-underline hover:text-foreground"
        >
          {list.more
            ? m.editor_ticket_list_more()
            : m.editor_ticket_list_open()}
        </a>
      }
    >
      {list.tickets.length === 0 ? (
        <p className="col-span-full py-1 text-muted-foreground">
          {m.editor_ticket_list_empty()}
        </p>
      ) : (
        list.tickets.map((ticket) => (
          <TicketListRow
            key={ticket.ticketId}
            ticketId={ticket.ticketId}
            view={ticket.view}
            link={
              // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- ItemLink labels it with the ticket
              <a
                href={ticket.href}
                ref={linkRef}
                onMouseDown={(e) => e.preventDefault()}
              />
            }
          />
        ))
      )}
    </TicketRows>
  )
}
