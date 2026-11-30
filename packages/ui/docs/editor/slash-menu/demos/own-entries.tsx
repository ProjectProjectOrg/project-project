import { SlashMenuInputKeys } from "@pp/ui/editor/slash-menu/slash-menu"
import {
  SlashMenuEntryPreview,
  SlashMenuPanel,
  type SlashMenuGroup
} from "@pp/ui/editor/slash-menu/slash-menu-panel"
import { CircleDot, GitBranch, Hash, Link, Type } from "@pp/ui/icons"
import { Input } from "@pp/ui/input"
import { useState } from "react"

const FIELDS = [
  {
    key: "ticket.id",
    label: "Ticket ID",
    icon: Hash,
    about: "The ticket's key.",
    example: "PP-12"
  },
  {
    key: "ticket.title",
    label: "Title",
    icon: Type,
    about: "The ticket's title.",
    example: "Fix the login redirect"
  },
  {
    key: "ticket.url",
    label: "Ticket link",
    icon: Link,
    about: "A link that opens the ticket.",
    example: "https://pp.example/t/PP-12"
  },
  {
    key: "ticket.status",
    label: "Status",
    icon: CircleDot,
    about: "Where the ticket is in your workflow.",
    example: "todo"
  },
  {
    key: "branch",
    label: "Branch name",
    icon: GitBranch,
    about:
      "A branch name with the ticket's key in it, so the GitHub integration links the branch and its pull request to the ticket.",
    example: "fix/PP-12-fix-the-login-redirect"
  }
] as const

const KEY_LABELS = {
  ctrl: "Ctrl",
  meta: "Win",
  alt: "Alt",
  shift: "Shift",
  enter: "Enter",
  escape: "Esc",
  backspace: "Backspace",
  delete: "Delete",
  tab: "Tab",
  space: "Space"
}

// The same menu with entries of your own (the T3 Code prompt's fields):
// one labelled group, rows with an icon, and a preview of the highlighted
// entry with an example. In an editor, SlashCommandPlugin opens it on "/".
export default function SlashMenuOwnEntries() {
  const [query, setQuery] = useState("")
  const [input, setInput] = useState<HTMLInputElement | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const needle = query.toLowerCase()
  const groups = [
    {
      label: "Fields",
      entries: FIELDS.filter((field) =>
        field.label.toLowerCase().includes(needle)
      ).map((field) => ({
        key: field.key,
        label: field.label,
        icon: field.icon
      }))
    }
  ] satisfies ReadonlyArray<SlashMenuGroup>
  return (
    <div className="@container flex w-full flex-col items-center gap-3">
      <div className="flex w-full max-w-[44rem] items-center gap-3">
        <Input
          ref={setInput}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          role="combobox"
          aria-expanded
          aria-label="Filter fields"
          placeholder="Type to filter: “title”, “branch”…"
          className="flex-1"
        />
        <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
          {picked === null ? "Nothing picked" : `Picked ${picked}`}
        </span>
      </div>
      <SlashMenuPanel
        groups={groups}
        showGroupLabels
        renderPreview={(key) => {
          const field = FIELDS.find((candidate) => candidate.key === key)
          if (field === undefined) return null
          const Icon = field.icon
          return (
            <SlashMenuEntryPreview
              entryKey={field.key}
              icon={<Icon strokeWidth={1.75} />}
              name={field.label}
              description={field.about}
            >
              <p className="rounded-md bg-muted px-2 py-1.5 text-caption">
                {field.example}
              </p>
            </SlashMenuEntryPreview>
          )
        }}
        listLabel="Fields"
        empty={`No field matches '/${query}'`}
        selectLabel="Select"
        keyLabels={KEY_LABELS}
        onPick={setPicked}
        keys={<SlashMenuInputKeys input={input} />}
        className="w-full max-w-[44rem]"
      />
    </div>
  )
}
