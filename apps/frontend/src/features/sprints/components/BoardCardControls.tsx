import { RegistryContext } from "@effect/atom-react"
import { hasSubTickets } from "@pp/shared"
import { HoverDelegate } from "@pp/ui/tooltip"
import { useRouter } from "@tanstack/react-router"
import * as Effect from "effect/Effect"
import * as Registry from "effect/reactivity/AtomRegistry"
import {
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from "react"

import {
  childTickets,
  childTicketsRequest
} from "@/features/tickets/atoms/childTickets"
import {
  FieldMenu,
  isFieldMenu,
  RowGitMenu,
  RowScope,
  RowTicketMenu,
  type FieldMenuState,
  type Target
} from "@/features/tickets/components/ticket-list/RowMenus"
import {
  createRowSources,
  RowSources,
  useFollowRow
} from "@/features/tickets/components/ticket-list/rowSources"
import {
  pointAnchor,
  useTicketContextMenu
} from "@/features/tickets/components/ticket-menu/useTicketContextMenu"
import { previewCard } from "@/features/tickets/components/ticket-preview/TicketPreview"
import { keyLabels } from "@/lib/keyLabels"

type Sources = ReturnType<typeof createRowSources>

type MenuAt = Parameters<ReturnType<typeof useTicketContextMenu>["showAt"]>[0]

const PRELOAD_DELAY_MS = 50

const cardTarget = (sources: Sources, element: Element) => {
  const card = element.closest<HTMLElement>("[data-board-card]")
  const source = card === null ? undefined : sources.get(card)
  if (card === null || source === undefined) return null
  return { source, row: card, anchor: card } satisfies Target
}

const fieldAnchor = (field: FieldMenuState, card: Element) =>
  (field.anchor.isConnected
    ? field.anchor
    : card.querySelector<HTMLElement>(`[data-row-menu="${field.kind}"]`)) ??
  field.row

const inTextField = (target: Element) =>
  target.closest("input, textarea, select, [contenteditable='true']") !== null

const opensContextMenu = (event: KeyboardEvent) =>
  (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey

export function BoardCardControls({
  children
}: Readonly<{ children: ReactNode }>) {
  const root = useRef<HTMLDivElement>(null)
  const delegated = use(RowSources) !== null
  const registry = use(RegistryContext)
  const router = useRouter()
  const [sources] = useState(createRowSources)
  const [field, setField] = useState<FieldMenuState | null>(null)
  const [menuTarget, setMenuTarget] = useState<Target | null>(null)
  const [gitTarget, setGitTarget] = useState<Target | null>(null)
  const ticketMenu = useTicketContextMenu()
  const gitMenu = useTicketContextMenu()
  useMarkOpen(field?.open ? field.anchor : null, true)
  useMarkOpen(ticketMenu.open ? (menuTarget?.row ?? null) : null, false)
  useMarkOpen(gitMenu.open ? (gitTarget?.anchor ?? null) : null, false)

  useFollowRow(sources, field, setField, fieldAnchor)
  useFollowRow(sources, menuTarget, setMenuTarget)
  useFollowRow(sources, gitTarget, setGitTarget)

  const openMenu = (target: Target, element: Element, at: MenuAt | null) => {
    const chip = element.closest<HTMLElement>("[data-git-chip]")
    if (chip === null) {
      setMenuTarget(target)
      ticketMenu.showAt(at ?? target.row)
    } else {
      setGitTarget({ ...target, anchor: chip })
      gitMenu.showAt(at ?? chip)
    }
  }

  useCardEvents(root, {
    targetOf: (element) => cardTarget(sources, element),
    preload: ({ source }) => {
      void router
        .preloadRoute({
          to: "/orgs/$orgSlug/projects/$slug/tickets/$id",
          params: { ...source.project.params, id: source.ticket.id },
          search: source.search ?? {}
        })
        .catch(() => undefined)
      if (hasSubTickets(source.ticket)) {
        void Effect.runPromise(
          Registry.getResult(
            registry,
            childTickets(
              childTicketsRequest(
                source.project.params.orgSlug,
                source.project.params.slug,
                source.ticket.id
              )
            )
          ).pipe(Effect.ignore)
        )
      }
    },
    click: (event, target, element) => {
      const opener = element.closest<HTMLElement>("[data-row-menu]")
      const kind = opener?.dataset.rowMenu
      if (
        opener !== null &&
        isFieldMenu(kind) &&
        !opener.matches(":disabled")
      ) {
        setField((current) => ({
          ...target,
          anchor: opener,
          kind,
          open: true,
          id: (current?.id ?? 0) + 1
        }))
        return
      }
      const link = element.closest<HTMLAnchorElement>("a[href]")
      const href = link?.getAttribute("href")
      if (
        !link ||
        !href?.startsWith("/") ||
        link.target !== "" ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return
      event.preventDefault()
      void router.navigate({
        href,
        state: link.matches("[data-item-link]")
          ? { ticketTitle: target.source.ticket.title }
          : undefined
      })
    },
    contextMenu: (event, target, element) => {
      event.preventDefault()
      openMenu(target, element, pointAnchor(event.clientX, event.clientY))
    },
    keyDown: (event, target, element) => {
      if (!opensContextMenu(event)) return
      event.preventDefault()
      event.stopPropagation()
      openMenu(target, element, null)
    }
  })

  return (
    <div ref={root} className="contents">
      <RowSources value={sources}>{children}</RowSources>
      {!delegated && (
        <HoverDelegate
          root={root}
          side="bottom"
          keyLabels={keyLabels()}
          card={(trigger) => previewCard(registry, trigger)}
        />
      )}
      {field !== null && (
        <RowScope source={field.source}>
          <FieldMenu
            key={field.id}
            menu={field}
            onOpenChange={(open) =>
              setField((current) => current && { ...current, open })
            }
          />
        </RowScope>
      )}
      {menuTarget !== null && (
        <RowScope source={menuTarget.source}>
          <RowTicketMenu
            key={menuTarget.source.key}
            source={menuTarget.source}
            context={ticketMenu}
          />
        </RowScope>
      )}
      {gitTarget !== null && (
        <RowScope source={gitTarget.source}>
          <RowGitMenu
            key={gitTarget.source.key}
            target={gitTarget}
            context={gitMenu}
          />
        </RowScope>
      )}
    </div>
  )
}

type CardEvents = Readonly<{
  targetOf: (element: Element) => Target | null
  preload: (target: Target) => void
  click: (event: MouseEvent, target: Target, element: Element) => void
  contextMenu: (event: MouseEvent, target: Target, element: Element) => void
  keyDown: (event: KeyboardEvent, target: Target, element: Element) => void
}>

function useCardEvents(
  root: RefObject<HTMLElement | null>,
  events: CardEvents
) {
  const latest = useRef(events)
  useLayoutEffect(() => {
    latest.current = events
  })
  useEffect(() => {
    const element = root.current
    if (element === null) return undefined
    let preloadCard: Element | null = null
    let preloadTimer: number | undefined
    const onCard = (
      event: Event,
      run: (target: Target, element: Element) => void
    ) => {
      const at = event.target instanceof Element ? event.target : null
      const target = at === null ? null : latest.current.targetOf(at)
      if (at !== null && target !== null && !inTextField(at)) run(target, at)
    }
    const onClick = (event: MouseEvent) => {
      if (!event.defaultPrevented)
        onCard(event, (target, at) => latest.current.click(event, target, at))
    }
    const onContextMenu = (event: MouseEvent) =>
      onCard(event, (target, at) =>
        latest.current.contextMenu(event, target, at)
      )
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.defaultPrevented)
        onCard(event, (target, at) => latest.current.keyDown(event, target, at))
    }
    const onPointerOver = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (target === null) return
      const card = target.closest("[data-board-card]")
      if (card === preloadCard) return
      window.clearTimeout(preloadTimer)
      preloadCard = card
      const found = latest.current.targetOf(target)
      if (found !== null)
        preloadTimer = window.setTimeout(
          () => latest.current.preload(found),
          PRELOAD_DELAY_MS
        )
    }
    const onPointerOut = (event: PointerEvent) => {
      const next =
        event.relatedTarget instanceof Node ? event.relatedTarget : null
      if (preloadCard !== null && !(next && preloadCard.contains(next))) {
        window.clearTimeout(preloadTimer)
        preloadCard = null
      }
    }
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target instanceof Element ? event.target : null
      const found = target?.matches("[data-item-link]")
        ? latest.current.targetOf(target)
        : null
      if (found !== null) latest.current.preload(found)
    }
    element.addEventListener("click", onClick)
    element.addEventListener("contextmenu", onContextMenu)
    element.addEventListener("keydown", onKeyDown)
    element.addEventListener("pointerover", onPointerOver)
    element.addEventListener("pointerout", onPointerOut)
    element.addEventListener("focusin", onFocusIn)
    return () => {
      window.clearTimeout(preloadTimer)
      element.removeEventListener("click", onClick)
      element.removeEventListener("contextmenu", onContextMenu)
      element.removeEventListener("keydown", onKeyDown)
      element.removeEventListener("pointerover", onPointerOver)
      element.removeEventListener("pointerout", onPointerOut)
      element.removeEventListener("focusin", onFocusIn)
    }
  }, [root])
}

function useMarkOpen(element: HTMLElement | null, expanded: boolean) {
  useLayoutEffect(() => {
    if (element === null) return undefined
    element.setAttribute("data-popup-open", "")
    if (expanded) element.setAttribute("aria-expanded", "true")
    return () => {
      element.removeAttribute("data-popup-open")
      if (expanded) element.removeAttribute("aria-expanded")
    }
  }, [element, expanded])
}
