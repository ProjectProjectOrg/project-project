import {
  useRef,
  useState,
  useCallback,
  useEffect,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  type SetStateAction
} from "react"

export type ItemRect = Readonly<{
  top: number
  height: number
  left: number
  width: number
}>

export type UseFluidHoverReturn = Readonly<{
  activeIndex: number | null
  setActiveIndex: Dispatch<SetStateAction<number | null>>
  itemRects: ReadonlyArray<ItemRect | undefined>
  isMeasured: boolean
  sessionRef: RefObject<number>
  handlers: Readonly<{
    onMouseMove: (e: ReactMouseEvent) => void
    onMouseEnter: () => void
    onMouseLeave: () => void
    onClick: (e: ReactMouseEvent) => void
  }>
  registerItem: (index: number, element: HTMLElement | null) => void
}>

type Axis = "x" | "y" | "xy"

type UseFluidHoverOptions = Readonly<{
  axis?: Axis
  isItemDisabled?: (element: HTMLElement) => boolean
  // How far outside an item (px) the pointer still picks the nearest one.
  // Unlimited by default, so gaps never drop the highlight; a list with
  // headers between its items sets a few px, so a header lights nothing.
  reach?: number
}>

type PickNearestInput = Readonly<{
  axis: Axis
  reach: number
  point: Readonly<{ x: number; y: number }>
  rects: ReadonlyArray<ItemRect | undefined>
  container: HTMLElement
  isDisabled: (index: number) => boolean
}>

const pickNearest = ({
  axis,
  reach,
  point,
  rects,
  container,
  isDisabled
}: PickNearestInput) => {
  const bounds = container.getBoundingClientRect()
  const scaleX =
    container.offsetWidth > 0 ? bounds.width / container.offsetWidth : 1
  const scaleY =
    container.offsetHeight > 0 ? bounds.height / container.offsetHeight : 1
  let closestIndex: number | null = null
  let closestDistance = Infinity
  let containingIndex: number | null = null
  // The pointer's distance outside the nearest item's box, for `reach`.
  let closestGap = Infinity

  for (let index = 0; index < rects.length; index++) {
    const r = rects[index]
    if (!r || isDisabled(index)) continue
    const left =
      bounds.left +
      (container.clientLeft + r.left - container.scrollLeft) * scaleX
    const top =
      bounds.top + (container.clientTop + r.top - container.scrollTop) * scaleY
    const width = r.width * scaleX
    const height = r.height * scaleY
    const insideX = point.x >= left && point.x <= left + width
    const insideY = point.y >= top && point.y <= top + height
    const dx = point.x - (left + width / 2)
    const dy = point.y - (top + height / 2)
    const inside = { xy: insideX && insideY, x: insideX, y: insideY }[axis]
    if (inside) containingIndex = index
    const distance =
      axis === "xy" ? Math.hypot(dx, dy) : Math.abs(axis === "x" ? dx : dy)
    if (distance < closestDistance) {
      closestDistance = distance
      closestIndex = index
      const gapX = Math.max(0, Math.abs(dx) - width / 2)
      const gapY = Math.max(0, Math.abs(dy) - height / 2)
      closestGap = { xy: Math.hypot(gapX, gapY), x: gapX, y: gapY }[axis]
    }
  }

  return containingIndex ?? (closestGap <= reach ? closestIndex : null)
}

const ACTIVE_ATTR = "data-fluid-hover-active"
const ACTIVE_INDEX_ATTR = "data-fluid-hover-active-index"

const ACTIVATOR_SELECTOR =
  "a[href], button, [role='menuitem'], [role='menuitemradio'], [role='menuitemcheckbox'], [role='option'], [role='radio'], [role='checkbox'], [role='tab'], [role='link'], [role='button']"

const GAP_CONTROL_SELECTOR =
  "input, textarea, select, button, a, summary, [contenteditable], [role='textbox'], [role='searchbox'], [role='button']"

const resolveActivator = (element: HTMLElement) =>
  element.matches(ACTIVATOR_SELECTOR) || element.hasAttribute("tabindex")
    ? element
    : (element.querySelector<HTMLElement>(ACTIVATOR_SELECTOR) ?? element)

const measurementAttempts = 3

const hasLayoutBox = (element: HTMLElement) =>
  element.offsetParent !== null ||
  element.offsetWidth > 0 ||
  element.offsetHeight > 0

const rectWithin = (element: HTMLElement, container: HTMLElement) => {
  let top = element.offsetTop
  let left = element.offsetLeft
  let ancestor = element.offsetParent
  while (
    ancestor instanceof HTMLElement &&
    ancestor !== container &&
    container.contains(ancestor)
  ) {
    top += ancestor.offsetTop + ancestor.clientTop
    left += ancestor.offsetLeft + ancestor.clientLeft
    ancestor = ancestor.offsetParent
  }
  return {
    top,
    height: element.offsetHeight,
    left,
    width: element.offsetWidth
  }
}

const sameRects = (
  prev: ReadonlyArray<ItemRect | undefined>,
  next: ReadonlyArray<ItemRect | undefined>
) => {
  if (prev.length !== next.length) return false
  for (let i = 0; i < next.length; i++) {
    const p = prev[i]
    const r = next[i]
    if (p === r) continue
    if (
      p === undefined ||
      r === undefined ||
      p.top !== r.top ||
      p.left !== r.left ||
      p.width !== r.width ||
      p.height !== r.height
    )
      return false
  }
  return true
}

export function useFluidHover<T extends HTMLElement>(
  containerRef: RefObject<T | null>,
  { axis = "y", isItemDisabled, reach = Infinity }: UseFluidHoverOptions = {}
) {
  const itemsRef = useRef(new Map<number, HTMLElement>())
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const activeIndexRef = useRef<number | null>(null)
  activeIndexRef.current = activeIndex

  useEffect(() => {
    const container = containerRef.current
    if (activeIndex === null) container?.removeAttribute(ACTIVE_INDEX_ATTR)
    else container?.setAttribute(ACTIVE_INDEX_ATTR, String(activeIndex))
    const active =
      activeIndex === null ? undefined : itemsRef.current.get(activeIndex)
    active?.setAttribute(ACTIVE_ATTR, "")
    return () => {
      active?.removeAttribute(ACTIVE_ATTR)
      if (activeIndex !== null)
        // oxlint-disable-next-line react-hooks/exhaustive-deps -- reads the element registered now, by design
        itemsRef.current.get(activeIndex)?.removeAttribute(ACTIVE_ATTR)
    }
  }, [activeIndex, containerRef])
  const [itemRects, setItemRects] = useState<
    ReadonlyArray<ItemRect | undefined>
  >([])
  const [isMeasured, setIsMeasured] = useState(false)
  const itemRectsRef = useRef<ReadonlyArray<ItemRect | undefined>>([])
  const sessionRef = useRef(0)
  const inPopupRef = useRef(false)
  const rafIdRef = useRef<number | null>(null)
  const remeasureRafIdRef = useRef<number | null>(null)

  const runMeasurement = useCallback(() => {
    const container = containerRef.current
    if (!container) return false
    const elements = [...itemsRef.current]
    if (!elements.every(([, element]) => hasLayoutBox(element))) return false
    const rects: Array<ItemRect | undefined> = []
    for (const [index, element] of elements)
      rects[index] = rectWithin(element, container)
    if (!sameRects(itemRectsRef.current, rects)) {
      itemRectsRef.current = rects
      setItemRects(rects)
    }
    return true
  }, [containerRef])

  const scheduleMeasurement = useCallback(
    (attemptsLeft: number) => {
      if (remeasureRafIdRef.current !== null) {
        cancelAnimationFrame(remeasureRafIdRef.current)
      }
      remeasureRafIdRef.current = requestAnimationFrame(() => {
        remeasureRafIdRef.current = null
        if (runMeasurement()) {
          setIsMeasured(true)
        } else if (attemptsLeft > 1) {
          scheduleMeasurement(attemptsLeft - 1)
        }
      })
    },
    [runMeasurement]
  )

  const remeasure = useCallback(() => {
    setIsMeasured(false)
    scheduleMeasurement(measurementAttempts)
  }, [scheduleMeasurement])

  const itemRoRef = useRef<ResizeObserver | null>(null)
  const getItemRo = useCallback(() => {
    if (itemRoRef.current === null && typeof ResizeObserver !== "undefined") {
      itemRoRef.current = new ResizeObserver(() =>
        scheduleMeasurement(measurementAttempts)
      )
    }
    return itemRoRef.current
  }, [scheduleMeasurement])

  const registerItem = useCallback(
    (index: number, element: HTMLElement | null) => {
      if (element) {
        itemsRef.current.set(index, element)
        getItemRo()?.observe(element)
        if (index === activeIndexRef.current)
          element.setAttribute(ACTIVE_ATTR, "")
      } else {
        const previous = itemsRef.current.get(index)
        if (previous) itemRoRef.current?.unobserve(previous)
        previous?.removeAttribute(ACTIVE_ATTR)
        itemsRef.current.delete(index)
        if (index === activeIndexRef.current) {
          setActiveIndex((current) =>
            current === index && !itemsRef.current.has(index) ? null : current
          )
        }
      }
      remeasure()
    },
    [remeasure, getItemRo]
  )

  const handleMouseMove = useCallback(
    (e: ReactMouseEvent) => {
      const point = { x: e.clientX, y: e.clientY }

      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = null
      }

      // React bubbles events from portaled popups (a row's menu) through the
      // list without a mouseleave, so a move over the popup counts as leaving
      // it, and the next move over the list as entering it again.
      const target = e.target
      if (
        !(target instanceof Node) ||
        !containerRef.current?.contains(target)
      ) {
        inPopupRef.current = true
        setActiveIndex(null)
        return
      }
      if (inPopupRef.current) {
        inPopupRef.current = false
        sessionRef.current += 1
      }

      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null
        const container = containerRef.current
        if (!container) return
        setActiveIndex(
          pickNearest({
            axis,
            reach,
            point,
            rects: itemRectsRef.current,
            container,
            isDisabled: (index) => {
              const element = itemsRef.current.get(index)
              return (
                element !== undefined && (isItemDisabled?.(element) ?? false)
              )
            }
          })
        )
      })
    },
    [axis, containerRef, isItemDisabled, reach]
  )

  const handleMouseEnter = useCallback(() => {
    sessionRef.current += 1
  }, [])

  const handleMouseLeave = useCallback(() => {
    inPopupRef.current = false
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
    }
    setActiveIndex(null)
  }, [])

  const handleClick = useCallback((e: ReactMouseEvent) => {
    const target = e.target
    if (!(target instanceof Node)) return
    for (const element of itemsRef.current.values()) {
      if (element.contains(target)) return
    }
    if (!target.isConnected) return
    if (target instanceof Element && target.closest(GAP_CONTROL_SELECTOR))
      return
    const index = activeIndexRef.current
    if (index === null) return
    const element = itemsRef.current.get(index)
    if (!element) return
    resolveActivator(element).click()
  }, [])

  useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === "undefined") return undefined
    const ro = new ResizeObserver(() =>
      scheduleMeasurement(measurementAttempts)
    )
    ro.observe(container)
    return () => ro.disconnect()
  }, [containerRef, scheduleMeasurement])

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current)
      }
      if (remeasureRafIdRef.current !== null) {
        cancelAnimationFrame(remeasureRafIdRef.current)
      }
      itemRoRef.current?.disconnect()
      itemRoRef.current = null
    }
  }, [])

  return {
    activeIndex,
    setActiveIndex,
    itemRects,
    isMeasured,
    sessionRef,
    handlers: {
      onMouseMove: handleMouseMove,
      onMouseEnter: handleMouseEnter,
      onMouseLeave: handleMouseLeave,
      onClick: handleClick
    },
    registerItem
  }
}

export function useRegisterFluidHoverItem(
  registerItem:
    | ((index: number, element: HTMLElement | null) => void)
    | undefined,
  index: number | undefined,
  ref: RefObject<HTMLElement | null>
) {
  useEffect(() => {
    if (!registerItem || index === undefined) return undefined
    registerItem(index, ref.current)
    return () => registerItem(index, null)
  }, [index, registerItem, ref])
}
