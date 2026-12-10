import { RegistryContext } from "@effect/atom-react"
import { HoverDelegate } from "@pp/ui/tooltip"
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
    click: (target, element) => {
      const opener = element.closest<HTMLElement>("[data-row-menu]")
      const kind = opener?.dataset.rowMenu
      if (opener === null || !isFieldMenu(kind) || opener.matches(":disabled"))
        return
      setField((current) => ({
        ...target,
        anchor: opener,
        kind,
        open: true,
        id: (current?.id ?? 0) + 1
      }))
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
  click: (target: Target, element: Element) => void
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
        onCard(event, (target, at) => latest.current.click(target, at))
    }
    const onContextMenu = (event: MouseEvent) =>
      onCard(event, (target, at) =>
        latest.current.contextMenu(event, target, at)
      )
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.defaultPrevented)
        onCard(event, (target, at) => latest.current.keyDown(event, target, at))
    }
    element.addEventListener("click", onClick)
    element.addEventListener("contextmenu", onContextMenu)
    element.addEventListener("keydown", onKeyDown)
    return () => {
      element.removeEventListener("click", onClick)
      element.removeEventListener("contextmenu", onContextMenu)
      element.removeEventListener("keydown", onKeyDown)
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
