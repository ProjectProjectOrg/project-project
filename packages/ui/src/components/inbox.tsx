import {
  createContext,
  use,
  useLayoutEffect,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject
} from "react"

import { cn } from "../lib/utils"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger
} from "./context-menu"
import { Check } from "./icons"
import { itemSurfaceClass } from "./item-link"
import {
  ListHoverScope,
  rowLinkReachClass,
  useRowSurfaceClass
} from "./list-row"
import {
  ListSectionBody,
  ListSectionHeader,
  type ListSectionHeaderProps
} from "./list-section"
import { TextSwap } from "./text-swap"
import { HoverSide } from "./tooltip"

function Header({ className, ...props }: ComponentProps<"header">) {
  return (
    <header
      data-slot="inbox-header"
      className={cn(
        "flex h-12 shrink-0 items-center gap-2 pr-2 pl-6",
        className
      )}
      {...props}
    />
  )
}

function Heading({
  count,
  countLabel,
  className,
  children,
  ...props
}: ComponentProps<"h2"> & Readonly<{ count?: number; countLabel?: string }>) {
  return (
    <h2
      className={cn(
        "flex min-w-0 flex-1 items-baseline gap-2 text-title font-semibold",
        className
      )}
      {...props}
    >
      <span className="truncate">{children}</span>
      {count !== undefined && count > 0 && (
        <span
          aria-label={countLabel}
          className="flex text-caption font-normal text-muted-foreground tabular-nums"
        >
          <TextSwap>{String(count)}</TextSwap>
        </span>
      )}
    </h2>
  )
}

function HeaderActions({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("flex shrink-0 items-center gap-1", className)}
      {...props}
    />
  )
}

function List({
  className,
  children
}: Readonly<{ className?: string; children: ReactNode }>) {
  return (
    <ListHoverScope>
      <div
        className={cn(
          "relative flex flex-col gap-3 px-2 [--list-icon:1.75rem]",
          className
        )}
      >
        {children}
      </div>
    </ListHoverScope>
  )
}

// A run of entries under the backlog's sticky, collapsible section header.
function Group({
  children,
  ...header
}: Pick<
  ListSectionHeaderProps,
  "icon" | "label" | "count" | "countLabel" | "collapseLabel"
> &
  Readonly<{ children: ReactNode }>) {
  const [collapsed, setCollapsed] = useState(false)
  return (
    <section data-slot="inbox-group" className="flex flex-col">
      <ListSectionHeader
        {...header}
        collapsed={collapsed}
        onToggleCollapsed={() => setCollapsed((current) => !current)}
      />
      <ListSectionBody collapsed={collapsed}>{children}</ListSectionBody>
    </section>
  )
}

const MenuPresenceContext = createContext<((present: boolean) => void) | null>(
  null
)

type RowProps = Omit<ComponentProps<"div">, "ref"> &
  Readonly<{
    ref?: RefObject<HTMLDivElement | null>
    unread?: boolean
    selected?: boolean
  }>

function Row({
  unread = false,
  selected = false,
  className,
  children,
  ref,
  ...props
}: RowProps) {
  const surface = useRowSurfaceClass()
  const [hasMenu, setHasMenu] = useState(false)
  const row = (
    <div
      ref={ref}
      data-slot="inbox-row"
      data-unread={unread || undefined}
      data-selected={selected || undefined}
      {...props}
      className={cn(
        "group/inbox-row group/reveal relative col-span-full grid h-14 grid-cols-[var(--list-icon)_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5 py-2 pr-3 pl-[calc(var(--list-pad-start)+var(--list-lead)+var(--list-lead-gap))] text-left outline-none",
        itemSurfaceClass,
        surface,
        rowLinkReachClass,
        className
      )}
    />
  )
  return (
    <HoverSide side="bottom">
      <MenuPresenceContext value={setHasMenu}>
        <ContextMenu disabled={!hasMenu}>
          <ContextMenuTrigger render={row}>
            <span
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-[calc(var(--list-pad-start)+var(--list-lead)/2)] size-1.5 -translate-1/2 scale-40 rounded-full bg-foreground opacity-0 transition-[scale,opacity] duration-150 ease-standard group-data-unread/inbox-row:scale-100 group-data-unread/inbox-row:opacity-100"
            />
            {children}
          </ContextMenuTrigger>
        </ContextMenu>
      </MenuPresenceContext>
    </HoverSide>
  )
}

function Avatar({
  reason,
  className,
  children
}: Readonly<{ reason?: ReactNode; className?: string; children: ReactNode }>) {
  return (
    <span
      className={cn(
        "pointer-events-none relative row-span-2 flex size-7",
        className
      )}
    >
      {children}
      {reason !== undefined && (
        <span
          aria-hidden
          className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-(--surface) text-foreground transition-colors group-data-selected/inbox-row:bg-[color-mix(in_srgb,var(--surface),var(--foreground)_6%)] [&_svg]:size-[11px]"
        >
          {reason}
        </span>
      )}
    </span>
  )
}

function Message({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="inbox-message"
      className={cn("flex min-w-0 items-center gap-1.5 text-body", className)}
      {...props}
    />
  )
}

function Text({ className, children, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="inbox-text"
      className={cn("group/inbox-text min-w-0 flex-1 truncate", className)}
      {...props}
    >
      {children}
    </span>
  )
}

function Actor({ className, children, ...props }: ComponentProps<"span">) {
  return (
    <>
      <span
        className={cn(
          "text-foreground group-data-unread/inbox-row:font-semibold group-has-[[data-kind=said]]/inbox-text:after:content-[':']",
          className
        )}
        {...props}
      >
        {children}
      </span>{" "}
    </>
  )
}

function Summary({
  kind = "said",
  className,
  ...props
}: ComponentProps<"span"> & Readonly<{ kind?: "said" | "event" }>) {
  return (
    <span
      data-kind={kind}
      className={cn(
        "text-muted-foreground",
        kind === "said" && "group-data-unread/inbox-row:text-foreground",
        className
      )}
      {...props}
    />
  )
}

function Mention({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="inbox-mention"
      className={cn("text-state-info-ink", className)}
      {...props}
    />
  )
}

function Count({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "shrink-0 text-caption text-muted-foreground tabular-nums",
        className
      )}
      {...props}
    />
  )
}

function Time({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "min-w-8 shrink-0 text-right text-caption text-muted-foreground tabular-nums",
        className
      )}
      {...props}
    />
  )
}

function Ticket({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "col-start-2 flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground [&>[data-slot=ticket-key]]:shrink-0",
        className
      )}
      {...props}
    />
  )
}

function Title({ className, ...props }: ComponentProps<"span">) {
  return <span className={cn("min-w-0 truncate", className)} {...props} />
}

function Resolved({ className, children, ...props }: ComponentProps<"span">) {
  return (
    <>
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1 text-state-success-ink",
          className
        )}
        {...props}
      >
        <Check className="size-3" strokeWidth={2} />
        {children}
      </span>
      <span aria-hidden>·</span>
    </>
  )
}

function RowContextMenu({
  className,
  children
}: Readonly<{ className?: string; children: ReactNode }>) {
  const setPresent = use(MenuPresenceContext)
  useLayoutEffect(() => {
    setPresent?.(true)
    return () => setPresent?.(false)
  }, [setPresent])
  return (
    <ContextMenuContent className={className}>{children}</ContextMenuContent>
  )
}

// A row's height in px (`h-14`), for laying rows out in an ItemList.
// Why an entry is in the inbox, on top of its open ticket: the row's avatar
// and message, its text wrapping instead of cut off, with an action under
// them. The avatar comes first.
//
//   <Inbox.Reason>
//     <Inbox.Avatar reason={<AtSign />}>…</Inbox.Avatar>
//     <Inbox.Message>…</Inbox.Message>
//     <Button>Go to comment</Button>
//   </Inbox.Reason>
function Reason({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="inbox-reason"
      className={cn(
        "grid grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-x-2 gap-y-1 rounded-[20px] py-3 pr-4 pl-6 shadow-[inset_0_0_0_1px_var(--border)] [corner-shape:var(--button-corner)] [&_[data-kind=said]]:text-foreground [&_[data-slot=inbox-message]]:items-start [&_[data-slot=inbox-text]]:whitespace-normal [&>:not(:first-child)]:col-start-2",
        className
      )}
      {...props}
    />
  )
}

export const inboxRowHeight = 56

export const Inbox = {
  Header,
  Heading,
  HeaderActions,
  List,
  Group,
  Row,
  Avatar,
  Message,
  Text,
  Actor,
  Summary,
  Mention,
  Count,
  Time,
  Ticket,
  Title,
  Resolved,
  Reason,
  ContextMenu: RowContextMenu
}

export type { RowProps as InboxRowProps }
