import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react"
import type { InboxEntry, InboxEntryId } from "@pp/shared"
import { Button } from "@pp/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from "@pp/ui/empty"
import {
  ArrowLeft,
  CalendarDays,
  Clock,
  Inbox as InboxIcon,
  InboxUnread
} from "@pp/ui/icons"
import { Inbox, inboxRowHeight } from "@pp/ui/inbox"
import { ItemList } from "@pp/ui/item-list"
import { isKeyboardNavigating } from "@pp/ui/lib/keyboard"
import { trackScrolling } from "@pp/ui/lib/scrolling"
import { SplitPane } from "@pp/ui/split-pane"
import { TextSwap } from "@pp/ui/text-swap"
import { ShortcutTooltip } from "@pp/ui/tooltip"
import { HotkeysProvider } from "@tanstack/react-hotkeys"
import { getRouteApi, Link } from "@tanstack/react-router"
import * as DateTime from "effect/DateTime"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import {
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type ReactNode
} from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { PageFill, PageHeader } from "@/components/shell/Page"
import {
  actedInboxEntry,
  deleteInboxEntry,
  INBOX_PAGE,
  inboxCountRequest,
  inboxEntries,
  inboxRequest,
  readAllInboxEntries,
  readInboxEntry,
  unreadInboxCount,
  unreadInboxEntry,
  type InboxRequest
} from "@/features/inbox/atoms/inbox"
import { InboxEntryKeys } from "@/features/inbox/components/InboxEntryKeys"
import { InboxEntryRow } from "@/features/inbox/components/InboxEntryRow"
import {
  InboxProjectChanges,
  InboxTicketPane
} from "@/features/inbox/components/InboxTicketPane"
import { useInboxPolling } from "@/features/inbox/hooks/useInboxPolling"
import { unreadCount } from "@/features/inbox/lib/entries"
import {
  groupByDay,
  rememberEntries,
  shownEntries,
  type SeenEntries,
  type ShownEntry
} from "@/features/inbox/lib/visit"
import { appHotkeys } from "@/lib/appHotkeys"
import { keyLabels } from "@/lib/keyLabels"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

const routeApi = getRouteApi("/_authed/orgs/$orgSlug/inbox")

const WIDE = "(min-width: 1024px)"

const subscribeWide = (notify: () => void) => {
  const query = window.matchMedia(WIDE)
  query.addEventListener("change", notify)
  return () => query.removeEventListener("change", notify)
}

const useWide = () =>
  useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches)

const nowDate = () => DateTime.toDate(DateTime.nowUnsafe())

function CaughtUp() {
  return (
    <Empty variant="plain" className="min-h-0 flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <InboxIcon strokeWidth={1.75} />
        </EmptyMedia>
        <EmptyTitle>{m.inbox_caught_up_title()}</EmptyTitle>
        <EmptyDescription>{m.inbox_caught_up_body()}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function NothingOpen() {
  return (
    <Empty variant="plain" className="h-full min-h-0">
      <EmptyHeader>
        <EmptyTitle>{m.inbox_nothing_open_title()}</EmptyTitle>
        <EmptyDescription>{m.inbox_nothing_open_body()}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function useInboxFailure(req: InboxRequest) {
  const acted = useAtomValue(actedInboxEntry(req))
  const key = { req, id: acted ?? ("" as InboxEntryId) }
  const failures = [
    useAtomValue(readAllInboxEntries(req)),
    useAtomValue(readInboxEntry(key)),
    useAtomValue(unreadInboxEntry(key)),
    useAtomValue(deleteInboxEntry(key))
  ].map((result) => mutationErrorText(result))
  return failures.find((failure) => failure !== null) ?? null
}

function Header({
  req,
  loaded
}: Readonly<{ req: InboxRequest; loaded: number }>) {
  const count = useAtomValue(
    unreadInboxCount(inboxCountRequest(req.params.orgSlug))
  )
  const unread = AsyncResult.isSuccess(count) ? count.value : loaded
  const readAll = useAtomSet(readAllInboxEntries(req))
  const failure = useInboxFailure(req)
  return (
    <div className="flex items-end justify-between gap-4">
      <PageHeader>
        <h1>{m.inbox_title()}</h1>
        <p className={failure === null ? undefined : "text-destructive!"}>
          <TextSwap>
            {failure ??
              (unread === 0
                ? m.inbox_nothing_unread()
                : m.inbox_unread_count({ count: unread }))}
          </TextSwap>
        </p>
      </PageHeader>
      {unread === 0 ? null : (
        <ShortcutTooltip
          hotkey={appHotkeys["inbox.mark-all-read"]}
          keyLabels={keyLabels()}
        >
          <Button
            variant="ghost"
            size="sm"
            onClick={() => readAll({ upTo: nowDate() })}
          >
            <InboxUnread strokeWidth={1.75} className="size-4" />
            {m.inbox_mark_all_read()}
          </Button>
        </ShortcutTooltip>
      )}
    </div>
  )
}

function EntryList({
  req,
  shown,
  selected,
  select,
  older
}: Readonly<{
  req: InboxRequest
  shown: ReadonlyArray<ShownEntry>
  selected: InboxEntryId | null
  select: (entry: InboxEntry | null) => void
  older: Older | null
}>) {
  const groups = groupByDay(shown, nowDate())
  // A keyboard step lands on a row by focusing it; the inbox opens that entry.
  const selectFocused = (event: FocusEvent<HTMLDivElement>) => {
    if (!isKeyboardNavigating(event.target)) return
    const key =
      event.target.closest<HTMLElement>("[data-item-key]")?.dataset.itemKey
    const entry = shown.find((item) => item.entry.id === key)?.entry
    if (entry !== undefined && entry.id !== selected) select(entry)
  }
  const group = (
    icon: ReactNode,
    label: string,
    items: ReadonlyArray<ShownEntry>
  ) =>
    items.length === 0 ? null : (
      <Inbox.Group
        icon={icon}
        label={label}
        count={items.length}
        countLabel={m.inbox_group_count({ count: items.length })}
        collapseLabel={m.inbox_group_collapse({ label })}
      >
        <ItemList.Rows
          rowKeys={items.map(({ entry }) => entry.id)}
          rowHeight={inboxRowHeight}
        >
          {(index) => (
            <InboxEntryRow
              req={req}
              entry={items[index].entry}
              resolved={items[index].resolved}
              selected={items[index].entry.id === selected}
            />
          )}
        </ItemList.Rows>
      </Inbox.Group>
    )
  return (
    <div className="pb-2" onFocus={selectFocused}>
      <Inbox.List>
        {group(
          <CalendarDays strokeWidth={1.75} className="size-4" />,
          m.inbox_group_today(),
          groups.today
        )}
        {group(
          <Clock strokeWidth={1.75} className="size-4" />,
          m.inbox_group_earlier(),
          groups.earlier
        )}
      </Inbox.List>
      {older === null ? null : (
        <div className="px-4 pt-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={older.loading}
            onClick={older.show}
          >
            {older.loading ? m.inbox_showing_older() : m.inbox_show_older()}
          </Button>
        </div>
      )}
    </div>
  )
}

type Older = Readonly<{ loading: boolean; show: () => void }>

function InboxView({
  req,
  latest,
  selectedId,
  older
}: Readonly<{
  req: InboxRequest
  latest: ReadonlyArray<InboxEntry>
  selectedId: InboxEntryId | null
  older: Older | null
}>) {
  const navigate = routeApi.useNavigate()
  const [seen, setSeen] = useState<SeenEntries>(() =>
    rememberEntries(new Map(), latest)
  )
  const [rememberedFrom, setRememberedFrom] = useState(latest)
  if (rememberedFrom !== latest) {
    setRememberedFrom(latest)
    setSeen(rememberEntries(seen, latest))
  }
  const shown = useMemo(
    () => shownEntries(seen, latest, selectedId),
    [seen, latest, selectedId]
  )
  const selected =
    shown.find((item) => item.entry.id === selectedId)?.entry ?? null
  const select = useCallback(
    (entry: InboxEntry | null) =>
      void navigate({
        search: entry === null ? {} : { entry: entry.id },
        replace: true
      }),
    [navigate]
  )
  const wide = useWide()
  return (
    <ItemList.Keyboard scope="inbox-list" start={selected?.id ?? null}>
      <InboxEntryKeys
        req={req}
        shown={shown}
        selected={selected}
        select={select}
        listShown={wide || selected === null}
      />
      {shown.length === 0 ? (
        <CaughtUp />
      ) : (
        <EntryPanes
          req={req}
          shown={shown}
          selected={selected}
          select={select}
          older={older}
          wide={wide}
        />
      )}
    </ItemList.Keyboard>
  )
}

function EntryPanes({
  req,
  shown,
  selected,
  select,
  older,
  wide
}: Readonly<{
  req: InboxRequest
  shown: ReadonlyArray<ShownEntry>
  selected: InboxEntry | null
  select: (entry: InboxEntry | null) => void
  older: Older | null
  wide: boolean
}>) {
  const entries = (
    <EntryList
      req={req}
      shown={shown}
      selected={selected?.id ?? null}
      select={select}
      older={older}
    />
  )
  // Beside the ticket the list scrolls on its own; narrow, the page scrolls it.
  // The 4px inset lets a group header tell stuck from resting, so it lifts.
  const list = wide ? (
    <div
      ref={trackScrolling}
      data-scroll-root=""
      className="relative h-full overflow-y-auto overscroll-y-none"
    >
      <div data-scroll-content className="relative pt-1">
        {entries}
      </div>
    </div>
  ) : (
    entries
  )
  const ticket =
    selected === null ? null : (
      <>
        <InboxProjectChanges
          orgSlug={req.params.orgSlug}
          slug={selected.ticket.projectSlug}
        />
        <InboxTicketPane key={selected.id} req={req} entry={selected} />
      </>
    )
  if (!wide)
    return ticket === null ? (
      list
    ) : (
      <div className="flex flex-col gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          render={
            <Link to="/orgs/$orgSlug/inbox" params={req.params} search={{}} />
          }
        >
          <ArrowLeft strokeWidth={1.75} className="size-4" />
          {m.inbox_back()}
        </Button>
        {ticket}
      </div>
    )
  return (
    <SplitPane.Root id="inbox">
      <SplitPane.Panel id="list" defaultSize="38%" minSize={320} maxSize="60%">
        {list}
      </SplitPane.Panel>
      <SplitPane.Divider aria-label={m.inbox_resize_list()} />
      <SplitPane.Panel id="ticket" minSize={420}>
        <div className="relative h-full overflow-y-auto px-6 pt-3 pb-6">
          {ticket ?? <NothingOpen />}
        </div>
      </SplitPane.Panel>
    </SplitPane.Root>
  )
}

const MAX_PAGES = 5

export function InboxPage() {
  const { orgSlug } = routeApi.useParams()
  const { entry } = routeApi.useSearch()
  const [pages, setPages] = useState(1)
  const req = inboxRequest(orgSlug, pages)
  const earlierReq = inboxRequest(orgSlug, Math.max(1, pages - 1))
  useInboxPolling(orgSlug, pages)
  const result = useAtomValue(inboxEntries(req))
  const earlier = useAtomValue(inboxEntries(earlierReq))
  const refresh = useAtomRefresh(inboxEntries(req))
  const growing =
    AsyncResult.isInitial(result) && AsyncResult.isSuccess(earlier)
  const viewReq = growing ? earlierReq : req
  const viewResult = growing ? earlier : result
  return (
    <HotkeysProvider scope="inbox">
      <PageFill className="gap-3">
        <Header
          req={viewReq}
          loaded={
            AsyncResult.isSuccess(viewResult)
              ? unreadCount(viewResult.value)
              : 0
          }
        />
        <div className="-mx-6 -mb-6 flex min-h-0 flex-1 flex-col">
          <AsyncView
            result={viewResult}
            reset={refresh}
            contained
            onInitial={() => null}
            onSuccess={({ value }) => (
              <InboxView
                key={orgSlug}
                req={viewReq}
                latest={value}
                selectedId={(entry ?? null) as InboxEntryId | null}
                older={
                  value.length < viewReq.pages * INBOX_PAGE ||
                  viewReq.pages >= MAX_PAGES
                    ? null
                    : { loading: growing, show: () => setPages(pages + 1) }
                }
              />
            )}
          />
        </div>
      </PageFill>
    </HotkeysProvider>
  )
}
