import {
  Disclosure,
  DisclosurePanel,
  DisclosureTrigger
} from "@pp/ui/disclosure"
import { FileText } from "@pp/ui/icons"
import { useState } from "react"

const PAGES = ["Code review", "Deploying", "On-call"]

// The live specimen: press the heading to fold the list. Open it reads
// "Pages ⌄"; closed, "Pages 3 ›", and the paragraph below slides with it.
export default function Overview() {
  const [open, setOpen] = useState(true)
  return (
    <div className="grid w-full max-w-md gap-1">
      <Disclosure open={open} onOpenChange={setOpen}>
        <h2>
          <DisclosureTrigger label="Pages" count={PAGES.length} />
        </h2>
        <DisclosurePanel>
          <ul className="grid gap-1 pt-2">
            {PAGES.map((page) => (
              <li
                key={page}
                className="flex h-8 items-center gap-2 text-body text-foreground"
              >
                <FileText
                  className="size-4 text-muted-foreground"
                  strokeWidth={1.75}
                />
                {page}
              </li>
            ))}
          </ul>
        </DisclosurePanel>
      </Disclosure>
      <p className="pt-4 text-body text-muted-foreground">
        How we build and ship things.
      </p>
    </div>
  )
}
