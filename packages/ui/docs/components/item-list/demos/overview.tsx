import { Chip } from "@pp/ui/chip"
import { Search } from "@pp/ui/icons"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput
} from "@pp/ui/input-group"
import { ItemLink } from "@pp/ui/item-link"
import { ItemList } from "@pp/ui/item-list"
import { ListHoverScope, ListRow, ListRowTitle } from "@pp/ui/list-row"
import { ListSectionBody, ListSectionHeader } from "@pp/ui/list-section"
import { TicketKey } from "@pp/ui/ticket-key"
import { useState } from "react"

import {
  PriorityField,
  StatusField,
  StatusIcon,
  type Priority,
  type Status
} from "../../list-row/demos/parts/tickets"

type Item = Readonly<{
  key: string
  id: string
  title: string
  project: string
  status: Status
  priority: Priority
}>

const PROJECTS = ["Atlas", "Billing", "Website"] as const
const TITLES = [
  "Sync conflict resolution for checklist items",
  "Photo uploads retry with backoff after reconnect",
  "Show VAT breakdown on invoice PDF",
  "Cookie banner covers the footer on mobile",
  "Cold start under 1.5s on older phones",
  "Announce focus changes to screen readers"
] as const
const PRIORITIES: ReadonlyArray<Priority> = ["urgent", "medium", "low"]

// Enough rows that only the ones in view mount: scroll and watch the
// rows' count in the inspector stay small.
const items = (status: Status, count: number) =>
  Array.from({ length: count }, (_, index) => {
    const project = PROJECTS[index % PROJECTS.length]
    const id = `${project.slice(0, 3).toUpperCase()}-${index + 1}`
    return {
      key: `${status}:${id}`,
      id,
      title: TITLES[index % TITLES.length],
      project,
      status,
      priority: PRIORITIES[index % PRIORITIES.length]
    } satisfies Item
  })

const SECTIONS = [
  { status: "progress", label: "In progress", items: items("progress", 12) },
  { status: "todo", label: "Todo", items: items("todo", 400) }
] as const

function Section({
  status,
  label,
  rows
}: Readonly<{ status: Status; label: string; rows: ReadonlyArray<Item> }>) {
  const [collapsed, setCollapsed] = useState(false)
  return (
    <div className="flex flex-col">
      <ListSectionHeader
        icon={<StatusIcon status={status} />}
        label={label}
        count={rows.length}
        countLabel={`${rows.length} tickets`}
        collapsed={collapsed}
        onToggleCollapsed={() => setCollapsed((current) => !current)}
        collapseLabel={`Toggle section ${label}`}
      />
      <ListSectionBody collapsed={collapsed}>
        <ItemList.Rows rowKeys={rows.map((row) => row.key)}>
          {(index) => {
            const row = rows[index]
            return (
              <ListRow
                link={
                  <ItemLink
                    href={`#${row.id}`}
                    aria-label={`${row.id} ${row.title}`}
                    onClick={(event) => event.preventDefault()}
                  />
                }
                status={<StatusField status={row.status} />}
                priority={<PriorityField priority={row.priority} />}
                ticketKey={
                  <TicketKey
                    value={row.id}
                    className="min-w-(--ticket-key-width)"
                  />
                }
                title={<ListRowTitle>{row.title}</ListRowTitle>}
                trailing={<Chip>{row.project}</Chip>}
              />
            )
          }}
        </ItemList.Rows>
      </ListSectionBody>
    </div>
  )
}

export default function Overview() {
  const [query, setQuery] = useState("")
  const match = (row: Item) =>
    `${row.id} ${row.title}`.toLowerCase().includes(query.toLowerCase())
  return (
    <div
      data-scroll-root
      className="relative h-[580px] w-full overflow-y-auto rounded-xl surface-page"
      style={{ "--ticket-key-width": "7ch" }}
    >
      <div data-scroll-content className="flex flex-col gap-3 px-6 pt-3 pb-6">
        <ItemList.Toolbar>
          <InputGroup>
            <InputGroupAddon>
              <Search className="size-4" strokeWidth={1.75} />
            </InputGroupAddon>
            <InputGroupInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search tickets by title or id…"
              aria-label="Search tickets"
            />
          </InputGroup>
        </ItemList.Toolbar>
        <ItemList.Keyboard scope="item-list-demo">
          <ListHoverScope>
            <div className="flex flex-col gap-1">
              {SECTIONS.map((section) => (
                <Section
                  key={section.status}
                  status={section.status}
                  label={section.label}
                  rows={section.items.filter(match)}
                />
              ))}
            </div>
          </ListHoverScope>
        </ItemList.Keyboard>
        <ItemList.ScrollFloor />
      </div>
    </div>
  )
}
