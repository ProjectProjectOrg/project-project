import {
  startTransition,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject
} from "react"
import { flushSync } from "react-dom"

import { covers, noRows, visibleRows, type RowRange } from "../lib/visibleRows"

const FIRST_PAINT = 600
const AHEAD = 2800
const BEHIND = 1600
const KEEP_AHEAD = 1400
const KEEP_BEHIND = 480
const EXPAND_DELAY_MS = 120

const same = (a: RowRange, b: RowRange) =>
  a.start === b.start && a.end === b.end

export function useVisibleRows(
  listRef: RefObject<HTMLElement | null>,
  count: number,
  stride: number
) {
  const [range, setRange] = useState(noRows)
  const requested = useRef(noRows)
  const expanded = useRef(false)
  useLayoutEffect(() => {
    requested.current = range
  }, [range])
  useLayoutEffect(() => {
    const list = listRef.current
    const root = list?.closest<HTMLElement>("[data-scroll-root]")
    const content = list?.closest("[data-scroll-content]")
    if (!list || !root || !content) return undefined
    let offset = 0
    let height = 0
    let hidden = false
    let lastTop = root.scrollTop
    let direction = 1
    const rows = (ahead: number, behind: number) =>
      visibleRows({
        top: root.scrollTop - offset,
        height,
        before: direction < 0 ? ahead : behind,
        after: direction > 0 ? ahead : behind,
        stride,
        count
      })
    const commit = (sync: boolean) => {
      const next = hidden
        ? noRows
        : expanded.current
          ? rows(AHEAD, BEHIND)
          : rows(FIRST_PAINT, FIRST_PAINT)
      if (same(requested.current, next)) return
      // A synchronous commit is on screen at once; any other is noted as
      // rendered by the effect above.
      if (sync) {
        requested.current = next
        flushSync(() => setRange(next))
      } else setRange(next)
    }
    const onScroll = () => {
      if (hidden) return
      const top = root.scrollTop
      if (top !== lastTop) direction = top > lastTop ? 1 : -1
      lastTop = top
      expanded.current = true
      if (!covers(requested.current, rows(KEEP_AHEAD, KEEP_BEHIND))) {
        commit(true)
      }
    }
    const measure = () => {
      hidden = list.getClientRects().length === 0
      offset =
        list.getBoundingClientRect().top -
        root.getBoundingClientRect().top +
        root.scrollTop
      height = root.clientHeight
      commit(false)
    }
    measure()
    const expand = expanded.current
      ? undefined
      : window.setTimeout(() => {
          expanded.current = true
          startTransition(() => commit(false))
        }, EXPAND_DELAY_MS)
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    observer.observe(content)
    observer.observe(root)
    root.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      window.clearTimeout(expand)
      observer.disconnect()
      root.removeEventListener("scroll", onScroll)
    }
  }, [listRef, count, stride])
  return range
}
