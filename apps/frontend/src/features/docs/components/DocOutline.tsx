import { cn } from "@pp/ui/lib/utils"
import type { LexicalEditor } from "lexical"
import { useCallback, useSyncExternalStore } from "react"

import {
  activeHeading,
  editorOutline,
  type OutlineHeading
} from "@/features/docs/lib/docOutline"
import { MetaRow } from "@/features/tickets/components/ticket-page/MetaRow"
import { m } from "@/paraglide/messages"

// A heading counts as being read once it's this far down the viewport.
const READING_LINE = 120

const subscribeScroll = (onChange: () => void) => {
  window.addEventListener("scroll", onChange, { capture: true, passive: true })
  window.addEventListener("resize", onChange)
  return () => {
    window.removeEventListener("scroll", onChange, { capture: true })
    window.removeEventListener("resize", onChange)
  }
}

// The doc's headings in the margin, the one being read marked; a click
// scrolls to it.
export function DocOutline({ editor }: Readonly<{ editor: LexicalEditor }>) {
  const headings = useSyncExternalStore(
    useCallback(
      (onChange: () => void) => editor.registerUpdateListener(onChange),
      [editor]
    ),
    () => editorOutline(editor)
  )
  const active = useSyncExternalStore(subscribeScroll, () =>
    activeHeading(
      headings.flatMap(({ key }) => {
        const element = editor.getElementByKey(key)
        return element === null
          ? []
          : [{ key, top: element.getBoundingClientRect().top }]
      }),
      // Scrolled to the end, the last headings can't reach the line: the
      // line drops to the bottom so they still get their turn.
      scrolledToEnd(editor.getRootElement()) ? window.innerHeight : READING_LINE
    )
  )
  if (headings.length < 2) return null
  return (
    <MetaRow label={m.project_docs_outline()}>
      <nav aria-label={m.project_docs_outline()} className="w-full">
        <ul className="flex flex-col border-l border-border">
          {headings.map((heading) => (
            <li key={heading.key}>
              <OutlineLink
                heading={heading}
                current={heading.key === active}
                onSelect={() => scrollToHeading(editor, heading.key)}
              />
            </li>
          ))}
        </ul>
      </nav>
    </MetaRow>
  )
}

function OutlineLink({
  heading,
  current,
  onSelect
}: Readonly<{
  heading: OutlineHeading
  current: boolean
  onSelect: () => void
}>) {
  return (
    <button
      type="button"
      aria-current={current ? "location" : undefined}
      onClick={onSelect}
      style={{ paddingLeft: `${(heading.depth + 1) * 12}px` }}
      className={cn(
        "group/heading relative block w-full py-0.5 text-left text-body text-muted-foreground transition-colors duration-150 before:absolute before:inset-y-0 before:-left-px before:w-0.5 before:bg-foreground before:opacity-0 before:transition-opacity before:duration-150 hover:text-foreground hover:duration-0",
        current && "text-foreground before:opacity-100"
      )}
    >
      <span className="block origin-left truncate transition-[scale] duration-150 group-active/heading:scale-[0.97]">
        {heading.text}
      </span>
    </button>
  )
}

function scrolledToEnd(element: HTMLElement | null) {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight + 1) {
      const { overflowY } = getComputedStyle(node)
      if (overflowY === "auto" || overflowY === "scroll")
        return node.scrollTop + node.clientHeight >= node.scrollHeight - 2
    }
  }
  return false
}

function scrollToHeading(editor: LexicalEditor, key: string) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  editor.getElementByKey(key)?.scrollIntoView({
    behavior: reduced ? "auto" : "smooth",
    block: "start"
  })
}
