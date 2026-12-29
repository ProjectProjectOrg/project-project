import { Button } from "@pp/ui/button"
import { Search, X } from "@pp/ui/icons"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput
} from "@pp/ui/input-group"
import { KbdShortcut } from "@pp/ui/kbd"
import { useRef } from "react"

import { useGlobalShortcut } from "@/hooks/useGlobalShortcut"
import { appHotkeys } from "@/lib/appHotkeys"
import { keyLabels } from "@/lib/keyLabels"
import { m } from "@/paraglide/messages"

export function DocSearch({
  value,
  onChange
}: Readonly<{ value: string; onChange: (value: string) => void }>) {
  const ref = useRef<HTMLInputElement>(null)
  useGlobalShortcut(appHotkeys["tickets.search"], ref)
  return (
    <InputGroup className="min-w-0 flex-1 basis-55">
      <InputGroupAddon>
        <Search className="size-4" strokeWidth={1.75} />
      </InputGroupAddon>
      <InputGroupInput
        ref={ref}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={m.project_docs_search()}
        aria-label={m.project_docs_search()}
        aria-keyshortcuts={appHotkeys["tickets.search"].defaultHotkey}
      />
      {value ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={() => {
            onChange("")
            ref.current?.focus()
          }}
          aria-label={m.project_docs_search_clear()}
          className="shrink-0"
        >
          <X strokeWidth={1.75} />
        </Button>
      ) : (
        <KbdShortcut
          keys={appHotkeys["tickets.search"].defaultHotkey}
          keyLabels={keyLabels()}
          aria-hidden
        />
      )}
    </InputGroup>
  )
}
