import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { useLexicalEditable } from "@lexical/react/useLexicalEditable"
import {
  $isTicketListNode,
  type TicketListNode
} from "@pp/editor-schema/ticket-list-node"
import { $getNodeByKey, type NodeKey } from "lexical"

import { Button } from "../../components/button"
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
  const [editor] = useLexicalComposerContext()
  const editable = useLexicalEditable()
  const setUrl = (next: string) =>
    editor.update(() => {
      const node = $getNodeByKey(nodeKey)
      if ($isTicketListNode(node)) node.setUrl(next)
    })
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
    <TicketList url={url} onUrlChange={editable ? setUrl : null}>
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
        <span contentEditable={false} className="mt-1 flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="-ml-3 text-muted-foreground"
            render={
              // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- its content is the Button it renders
              <a
                href={list.href}
                ref={linkRef}
                onMouseDown={(e) => e.preventDefault()}
              />
            }
          >
            {list.more
              ? m.editor_ticket_list_more()
              : m.editor_ticket_list_open()}
          </Button>
          {list.filters}
        </span>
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
