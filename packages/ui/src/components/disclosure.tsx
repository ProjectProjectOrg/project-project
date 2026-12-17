import { Collapsible } from "@base-ui/react/collapsible"
import type { ComponentProps } from "react"

import { cn } from "../lib/utils"
import { ChevronDown } from "./icons"

// A heading in the title's type that folds the list under it (sub-tickets,
// subpages): a plain button with the ghost button's hover, so the heading
// reads as text until pointed at, and the button's press. Its label hangs on the edge it's placed
// at: the hover fill sticks out by the padding, so the text lines up with
// the column under it (the rows' checkboxes or icons), not the rows' boxes.
// Exported for a heading that adds instead of folding (an empty list's "Add
// sub-tickets"), so both look the same.
export const disclosureTriggerClass =
  "group focus-ring -ml-2 inline-flex h-7 cursor-pointer items-center rounded-md px-2 text-title-compact/5 text-muted-foreground transition-colors outline-none motion-safe:transition-control motion-safe:duration-100 motion-safe:active:scale-[0.97] [corner-shape:var(--button-corner)] hover:bg-hover hover:text-foreground"

function Disclosure(props: ComponentProps<typeof Collapsible.Root>) {
  return <Collapsible.Root data-slot="disclosure" {...props} />
}

// Open, it reads "Pages ⌄"; closed, "Pages 3 ›": the count says what's
// folded away, so it shows only while closed. The heading's width follows
// it over 120ms on the standard ease-out (half the move lands in the first
// frame), and the chevron turns in 100ms, so the heading has answered
// before the list has moved. The digit itself never fades or gets sliced
// by the clip: it's gone the moment the heading opens, and back in one step
// 30ms into closing, once its room has mostly opened.
function DisclosureTrigger({
  label,
  count,
  className,
  ...props
}: Omit<ComponentProps<typeof Collapsible.Trigger>, "children"> &
  Readonly<{ label: string; count: number }>) {
  return (
    <Collapsible.Trigger
      data-slot="disclosure-trigger"
      className={cn(disclosureTriggerClass, className)}
      {...props}
    >
      <span className="text-foreground">{label}</span>
      <span className="grid grid-cols-[1fr] transition-[grid-template-columns,opacity] delay-[0ms,30ms] duration-[120ms,0ms] ease-standard group-data-panel-open:grid-cols-[0fr] group-data-panel-open:opacity-0 group-data-panel-open:delay-0 motion-reduce:transition-opacity">
        <span className="min-w-0 overflow-hidden">
          <span className="pl-1.5 tabular-nums">{count}</span>
        </span>
      </span>
      <ChevronDown
        aria-hidden
        strokeWidth={1.75}
        className="ml-1.5 size-3.5 -rotate-90 transition-transform duration-100 ease-standard group-data-panel-open:rotate-0 motion-reduce:transition-none"
      />
    </Collapsible.Trigger>
  )
}

// The panel's height follows its content (Base UI measures it), so whatever
// sits below slides up and down instead of jumping: 150ms on the standard
// ease-out, so most of the move lands in the first frames. The content
// fades faster than the height moves (100ms in, 60ms out), so a closing
// list is gone before the page slides up under it. Reduced motion keeps the
// fade. The panel clips with a 4px margin so focus rings outside its edge stay
// visible; the content inside clips flat, so anything poking past it (a row's
// 32px trailing chip) isn't measured and the height doesn't settle 2px off
// when the open ends. Rows draw their focus ring inset, so nothing is lost.
// It stays mounted (hidden) while closed, so opening doesn't wait a few
// frames for the content to mount and be measured.
function DisclosurePanel({
  className,
  children,
  ...props
}: ComponentProps<typeof Collapsible.Panel>) {
  return (
    <Collapsible.Panel
      data-slot="disclosure-panel"
      keepMounted
      className={cn(
        "h-(--collapsible-panel-height) overflow-clip transition-[height,opacity] duration-[150ms,100ms] ease-standard [overflow-clip-margin:4px] data-ending-style:h-0 data-ending-style:opacity-0 data-ending-style:duration-[150ms,60ms] data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-opacity",
        className
      )}
      {...props}
    >
      <div className="overflow-hidden">{children}</div>
    </Collapsible.Panel>
  )
}

export { Disclosure, DisclosurePanel, DisclosureTrigger }
