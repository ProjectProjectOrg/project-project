import type { Library } from "@pp/shared"
import type { ReactNode } from "react"

import type { BasicBlockKind } from "../../editor/basic-blocks"
import { LibraryContext } from "../blocks/block-chrome"
import { DitheredBlocks } from "../blocks/dithered-blocks"
import { hintsAsEmphasis } from "../blocks/synced-content"
import { Markdown } from "../markdown"
import { m } from "../messages"
import { SlashItem } from "./slash-menu-items"

export const BASIC_LITERALS: Readonly<Record<BasicBlockKind, string>> = {
  paragraph: "¶",
  "heading-1": "#",
  "heading-3": "###",
  "heading-4": "####",
  "heading-5": "#####",
  "heading-6": "######",
  heading: "##",
  checklist: "- [ ]",
  "bullet-list": "-",
  "numbered-list": "1.",
  code: "```",
  quote: ">",
  callout: "<callout>",
  toggle: "<details>",
  divider: "---",
  table: "| |",
  footnote: "[^1]",
  hint: "{{ }}"
}

const heading = (kind: BasicBlockKind) => (label: string) =>
  `${BASIC_LITERALS[kind]} ${label}`

// What each basic block looks like written out, around the item's label.
const BASIC_SAMPLES: Readonly<
  Record<BasicBlockKind, (label: string) => string>
> = {
  paragraph: (label) => label,
  "heading-1": heading("heading-1"),
  heading: heading("heading"),
  "heading-3": heading("heading-3"),
  "heading-4": heading("heading-4"),
  "heading-5": heading("heading-5"),
  "heading-6": heading("heading-6"),
  checklist: (label) => `- [x] ${label}\n- [ ] ${label}`,
  "bullet-list": (label) => `- ${label}\n- ${label}`,
  "numbered-list": (label) => `1. ${label}\n2. ${label}`,
  code: (label) => `\`\`\`\n${label}\n\`\`\``,
  quote: (label) => `> ${label}`,
  callout: (label) => `<callout>\n\n${label}\n\n</callout>`,
  toggle: (label) =>
    `<details>\n<summary>${label}</summary>\n\n${label}\n\n</details>`,
  divider: (label) => `${label}\n\n---\n\n${label}`,
  table: (label) => `| ${label} | ${label} |\n| --- | --- |\n|  |  |`,
  footnote: (label) => `${label}[^1]\n\n[^1]: ${label}`,
  hint: () => `*${m.editor_slash_hint_placeholder()}*`
}

const previewMarkdown = (item: SlashItem, label: string) =>
  SlashItem.$match(item, {
    block: ({ definition }) => hintsAsEmphasis(definition.content),
    basic: ({ basic }) => BASIC_SAMPLES[basic](label),
    gallery: () => null
  })

const previewDescription = (item: SlashItem) =>
  SlashItem.$match(item, {
    block: ({ definition }) => definition.description || null,
    basic: () => null,
    gallery: () => m.editor_slash_preview_gallery()
  })

export function SlashMenuPreview({
  item,
  icon,
  name,
  meta,
  library
}: Readonly<{
  item: SlashItem
  icon: ReactNode
  name: string
  meta: string | null
  library: Library
}>) {
  const description = previewDescription(item)
  const markdown = previewMarkdown(item, name)
  return (
    <div
      key={item.key}
      aria-hidden
      data-slash-preview={item.key}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden p-3"
    >
      <div className="flex flex-col gap-1">
        <span className="flex items-center gap-2 text-body font-semibold">
          {icon}
          <span className="min-w-0 flex-1 truncate">{name}</span>
          {SlashItem.$is("basic")(item) ? (
            <code className="shrink-0 rounded bg-muted px-1 font-mono text-micro text-muted-foreground">
              {BASIC_LITERALS[item.basic]}
            </code>
          ) : null}
        </span>
        {description === null ? null : (
          <p className="text-caption text-muted-foreground">{description}</p>
        )}
        {meta === null ? null : (
          <p className="text-micro text-muted-foreground">{meta}</p>
        )}
      </div>
      {markdown === null ? (
        <DitheredBlocks size={64} className="mt-2 self-center" />
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden [mask-image:linear-gradient(to_bottom,black_80%,transparent)]">
          <LibraryContext value={library}>
            <Markdown blocks="flat" size="compact">
              {markdown}
            </Markdown>
          </LibraryContext>
        </div>
      )}
    </div>
  )
}
