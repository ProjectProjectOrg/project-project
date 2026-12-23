import { useAtomRefresh, useAtomValue } from "@effect/atom-react"
import type { InstanceUser, UserId } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@pp/ui/empty"
import { ArrowLeft, Search } from "@pp/ui/icons"
import { Inbox } from "@pp/ui/inbox"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput
} from "@pp/ui/input-group"
import { ItemLink } from "@pp/ui/item-link"
import { trackScrolling } from "@pp/ui/lib/scrolling"
import { MemberAvatar } from "@pp/ui/member-avatar"
import { SplitPane } from "@pp/ui/split-pane"
import { useDebouncedValue } from "@tanstack/react-pacer"
import { getRouteApi, Link } from "@tanstack/react-router"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import { useState } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { NotFoundPage } from "@/components/shell/NotFoundPage"
import { PageFill, PageHeader } from "@/components/shell/Page"
import { SettingsSkeleton } from "@/components/shell/settings/SettingsSkeleton"
import { me } from "@/features/auth/atoms/auth"
import { useWide } from "@/hooks/useWide"
import { formatRelative, useNow } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

import { instanceUsers, instanceUsersRequest } from "../atoms/instanceUsers"
import { InstanceUserPane } from "./InstanceUserPane"
import { SignInMark, signInMethods } from "./SignInMethod"

const route = getRouteApi("/_authed/instance")

export function InstancePage() {
  const viewer = useAtomValue(me())
  if (AsyncResult.isSuccess(viewer) && !viewer.value.instanceAdmin) {
    return <NotFoundPage contained />
  }
  return (
    <PageFill className="gap-3">
      <PageHeader>
        <h1>{m.instance_accounts_title()}</h1>
        <p>{m.instance_accounts_description()}</p>
      </PageHeader>
      <div className="-mx-(--page-gutter) -mb-(--page-gutter) flex min-h-0 flex-1 flex-col">
        <Panes />
      </div>
    </PageFill>
  )
}

function Panes() {
  const { user } = route.useSearch()
  const wide = useWide()
  const list = <UserList selected={user} />
  const detail =
    user === undefined ? null : <InstanceUserPane key={user} userId={user} />
  if (!wide)
    return detail === null ? (
      list
    ) : (
      <div className="flex flex-col gap-2 px-(--page-gutter)">
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          render={<Link from="/instance" search={{}} />}
        >
          <ArrowLeft strokeWidth={1.75} className="size-4" />
          {m.instance_back()}
        </Button>
        {detail}
      </div>
    )
  return (
    <SplitPane.Root id="instance-accounts">
      <SplitPane.Panel id="list" defaultSize="38%" minSize={320} maxSize="60%">
        <div
          ref={trackScrolling}
          data-scroll-root=""
          className="relative h-full overflow-y-auto overscroll-y-none"
        >
          <div data-scroll-content className="relative">
            {list}
          </div>
        </div>
      </SplitPane.Panel>
      <SplitPane.Divider aria-label={m.instance_resize_list()} />
      <SplitPane.Panel id="account" minSize={420}>
        <div className="relative h-full overflow-y-auto overscroll-y-none px-2 pb-6">
          {detail ?? <NothingOpen />}
        </div>
      </SplitPane.Panel>
    </SplitPane.Root>
  )
}

function NothingOpen() {
  return (
    <Empty variant="plain" className="h-full min-h-0">
      <EmptyHeader>
        <EmptyTitle>{m.instance_nothing_open_title()}</EmptyTitle>
        <EmptyDescription>{m.instance_nothing_open_body()}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function UserList({ selected }: Readonly<{ selected: UserId | undefined }>) {
  const [draft, setDraft] = useState("")
  const [q] = useDebouncedValue(draft.trim(), { wait: 200 })
  return (
    <div className="flex flex-col gap-2 px-1 pb-2">
      <div className="px-2">
        <InputGroup>
          <InputGroupAddon>
            <Search className="size-4" strokeWidth={1.75} />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={m.instance_users_search_placeholder()}
            aria-label={m.instance_users_search_label()}
          />
        </InputGroup>
      </div>
      <UserPages key={q} q={q} selected={selected} />
    </div>
  )
}

function UserPages({
  q,
  selected
}: Readonly<{ q: string; selected: UserId | undefined }>) {
  const [cursors, setCursors] = useState<ReadonlyArray<string>>([])
  const pages: ReadonlyArray<string | undefined> = [undefined, ...cursors]
  return (
    <Inbox.List className="[--list-lead-gap:0px] [--list-lead:7px]">
      <div className="flex flex-col gap-1">
        {pages.map((cursor, index) => (
          <UserPage
            key={cursor ?? "first"}
            q={q}
            cursor={cursor}
            selected={selected}
            last={index === pages.length - 1}
            onMore={(next) => setCursors((current) => [...current, next])}
          />
        ))}
      </div>
    </Inbox.List>
  )
}

function UserPage({
  q,
  cursor,
  selected,
  last,
  onMore
}: Readonly<{
  q: string
  cursor: string | undefined
  selected: UserId | undefined
  last: boolean
  onMore: (cursor: string) => void
}>) {
  const atom = instanceUsers(instanceUsersRequest(q, cursor))
  const result = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)
  return (
    <AsyncView
      result={result}
      reset={refresh}
      contained
      onInitial={() => <SettingsSkeleton rows={6} />}
      onSuccess={({ value }) => (
        <>
          {value.items.length === 0 && cursor === undefined ? (
            <p className="py-10 text-center text-body text-muted-foreground">
              {m.instance_users_empty()}
            </p>
          ) : null}
          {value.items.map((user) => (
            <UserRow
              key={user.id}
              user={user}
              selected={user.id === selected}
            />
          ))}
          {last && value.nextCursor !== null ? (
            <div className="flex justify-center pt-2">
              <Button
                variant="ghost"
                onClick={() => {
                  if (value.nextCursor !== null) onMore(value.nextCursor)
                }}
              >
                {m.instance_users_show_more()}
              </Button>
            </div>
          ) : null}
        </>
      )}
    />
  )
}

function UserRow({
  user,
  selected
}: Readonly<{ user: InstanceUser; selected: boolean }>) {
  const now = useNow()
  return (
    <Inbox.Row selected={selected}>
      <ItemLink
        render={<Link from="/instance" search={{ user: user.id }} />}
        aria-current={selected ? "true" : undefined}
        aria-label={user.name || user.email}
      />
      <Inbox.Avatar>
        <MemberAvatar member={user} size={28} />
      </Inbox.Avatar>
      <Inbox.Message>
        <Inbox.Text>
          <span className="font-semibold">{user.name || user.email}</span>
          {user.disabled ? (
            <span className="text-muted-foreground">
              {" · "}
              {m.instance_user_disabled()}
            </span>
          ) : null}
        </Inbox.Text>
        <Inbox.Time>
          {user.lastActiveAt === null
            ? m.instance_users_never_active()
            : formatRelative(user.lastActiveAt, now)}
        </Inbox.Time>
      </Inbox.Message>
      <Inbox.Ticket>
        <Inbox.Title>{user.email}</Inbox.Title>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {signInMethods(user.signInMethods).map((method) => (
            <SignInMark key={method.id} id={method.id} />
          ))}
        </span>
      </Inbox.Ticket>
    </Inbox.Row>
  )
}
