import { LexicalComposer } from "@lexical/react/LexicalComposer"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { ContentEditable } from "@lexical/react/LexicalContentEditable"
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary"
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin"
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin"
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin"
import { T3CODE_PROMPT_FIELDS, type T3CodePromptField } from "@pp/shared"
import { useInlineChipKeys } from "@pp/ui/editor/inline-chip-keys"
import { SlashCommandPlugin } from "@pp/ui/editor/slash-menu/slash-command-plugin"
import {
  SlashMenuEntryPreview,
  type SlashMenuGroup
} from "@pp/ui/editor/slash-menu/slash-menu-panel"
import {
  CircleDot,
  FileText,
  Folder,
  GitBranch,
  Hash,
  Link,
  MessageSquare,
  Shapes,
  Type
} from "@pp/ui/icons"
import type { IconComponent } from "@pp/ui/lib/icon"
import * as Match from "effect/Match"
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $isLineBreakNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_HIGH,
  KEY_ENTER_COMMAND,
  type LexicalNode,
  TextNode
} from "lexical"
import { useCallback, useEffect, useState } from "react"

import {
  promptFieldHint,
  promptFieldLabel
} from "@/features/t3code/lib/promptFields"
import { parsePromptLine } from "@/features/t3code/lib/promptParts"
import { samplePromptValues } from "@/features/t3code/lib/promptSample"
import { keyLabels } from "@/lib/keyLabels"
import { m } from "@/paraglide/messages"

import {
  $createPromptFieldNode,
  $isPromptFieldNode,
  PromptFieldNode
} from "./PromptFieldNode"
import { $createSkillNode, SkillNode } from "./SkillNode"

// A chip that ends a line gets a space after it, as mentions do in the
// description editor: with no text beside it, the caret takes the chip's
// height. Saving trims trailing spaces, so the template doesn't change.
const TRAILING = " "

const nodesFor = (line: string) => {
  const parts = parsePromptLine(line)
  const nodes = parts.map((part) =>
    Match.value(part).pipe(
      Match.discriminatorsExhaustive("kind")({
        field: ({ field }) => $createPromptFieldNode(field),
        skill: ({ text }) => $createSkillNode(text),
        text: ({ text }) => $createTextNode(text)
      })
    )
  )
  return parts.at(-1)?.kind === "field"
    ? [...nodes, $createTextNode(TRAILING)]
    : nodes
}

/** The template as stored: each line without trailing spaces. */
export const templateText = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n")

/** Fills the editor with the template, one line break per newline. */
const $loadTemplate = (template: string) => {
  const root = $getRoot()
  root.clear()
  const paragraph = $createParagraphNode()
  template.split("\n").forEach((line, index) => {
    if (index > 0) paragraph.append($createLineBreakNode())
    paragraph.append(...nodesFor(line))
  })
  root.append(paragraph)
}

/**
 * Replaces `node` with `replacements`, keeping a caret that was in it at the
 * same place in the text. Without this, typing "$why" after other text in
 * the same node left the caret before the new skill.
 */
const $replaceKeepingCaret = (
  node: TextNode,
  replacements: ReadonlyArray<LexicalNode>
) => {
  const selection = $getSelection()
  const caret =
    $isRangeSelection(selection) &&
    selection.isCollapsed() &&
    selection.anchor.key === node.getKey()
      ? selection.anchor.offset
      : null
  const [first, ...rest] = replacements
  if (first === undefined) return
  node.replace(first)
  let previous = first
  for (const next of rest) {
    previous.insertAfter(next)
    previous = next
  }
  if (caret === null) return
  let start = 0
  for (const next of replacements) {
    const size = next.getTextContentSize()
    if ($isTextNode(next) && caret <= start + size) {
      const offset = Math.max(0, caret - start)
      next.select(offset, offset)
      return
    }
    start += size
  }
  previous.selectNext(0, 0)
}

/**
 * Typed text that becomes a field or a skill (pasting a template, typing
 * `{{ticket.id}}` or `$full-send`) is turned into chips as it appears, and a
 * skill that stops being one turns back into text.
 */
function TokensPlugin() {
  const [editor] = useLexicalComposerContext()
  useInlineChipKeys(editor, $isPromptFieldNode)
  useEffect(() => {
    const removeText = editor.registerNodeTransform(TextNode, (node) => {
      if (!node.isSimpleText()) return
      const parts = parsePromptLine(node.getTextContent())
      if (parts.length === 1 && parts[0]?.kind === "text") return
      $replaceKeepingCaret(node, nodesFor(node.getTextContent()))
    })
    const removeSkill = editor.registerNodeTransform(SkillNode, (node) => {
      const parts = parsePromptLine(node.getTextContent())
      if (parts.length === 1 && parts[0]?.kind === "skill") return
      $replaceKeepingCaret(node, nodesFor(node.getTextContent()))
    })
    return () => {
      removeText()
      removeSkill()
    }
  }, [editor])
  return null
}

const FIELD_ICONS = {
  "ticket.id": Hash,
  "ticket.title": Type,
  "ticket.url": Link,
  "ticket.type": Shapes,
  "ticket.status": CircleDot,
  "ticket.description": FileText,
  "project.name": Folder,
  branch: GitBranch,
  instructions: MessageSquare
} satisfies Record<T3CodePromptField, IconComponent>

/** The fields matching what's typed after "/", by name or key. */
const fieldGroups = (query: string) => {
  const needle = query.toLowerCase()
  return [
    {
      label: m.t3code_prompt_fields_label(),
      entries: T3CODE_PROMPT_FIELDS.filter(
        (field) =>
          field.includes(needle) ||
          promptFieldLabel(field).toLowerCase().includes(needle)
      ).map((field) => ({
        key: field,
        label: promptFieldLabel(field),
        icon: FIELD_ICONS[field]
      }))
    }
  ] satisfies ReadonlyArray<SlashMenuGroup>
}

const isField = (key: string): key is T3CodePromptField =>
  T3CODE_PROMPT_FIELDS.some((field) => field === key)

/** What a field is, and what it fills in for an example ticket. */
const fieldPreview = (key: string) => {
  if (!isField(key)) return null
  const Icon = FIELD_ICONS[key]
  return (
    <SlashMenuEntryPreview
      entryKey={key}
      icon={<Icon strokeWidth={1.75} />}
      name={promptFieldLabel(key)}
      description={promptFieldHint(key)}
    >
      <div className="flex flex-col gap-1">
        <span className="text-micro text-muted-foreground">
          {m.t3code_prompt_example()}
        </span>
        <p className="rounded-md bg-muted px-2 py-1.5 text-caption break-words whitespace-pre-wrap">
          {samplePromptValues()[key]}
        </p>
      </div>
    </SlashMenuEntryPreview>
  )
}

/**
 * Typing "/" opens the editor's slash menu with the fields, as in ticket
 * descriptions. A "/command" that matches no field stays text.
 */
function FieldMenuPlugin() {
  const onPick = useCallback((key: string) => {
    if (!isField(key)) return
    const node = $createPromptFieldNode(key)
    $getSelection()?.insertNodes([node])
    const next = node.getNextSibling()
    if (next === null || $isLineBreakNode(next)) {
      const space = $createTextNode(TRAILING)
      node.insertAfter(space)
      space.selectEnd()
    } else {
      node.selectNext(0, 0)
    }
  }, [])
  return (
    <SlashCommandPlugin
      groups={fieldGroups}
      onPick={onPick}
      showGroupLabels
      renderPreview={fieldPreview}
      listLabel={m.t3code_prompt_fields_label()}
      empty={(query) => m.t3code_prompt_no_field({ query })}
      selectLabel={m.t3code_prompt_select()}
      keyLabels={keyLabels()}
    />
  )
}

/** ⌘↵ (Ctrl+↵) saves. An open slash menu takes Enter first. */
function SubmitPlugin({ onSubmit }: Readonly<{ onSubmit: () => void }>) {
  const [editor] = useLexicalComposerContext()
  useEffect(
    () =>
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (event) => {
          if (event === null || !(event.metaKey || event.ctrlKey)) return false
          event.preventDefault()
          onSubmit()
          return true
        },
        COMMAND_PRIORITY_HIGH
      ),
    [editor, onSubmit]
  )
  return null
}

/**
 * The prompt template as text with chips: fields as labelled chips, skills
 * highlighted. `value` seeds it; remount with a new `key` to reset it.
 */
export function PromptEditor({
  value,
  onChange,
  onSubmit,
  labelledBy,
  describedBy
}: Readonly<{
  value: string
  onChange: (template: string) => void
  onSubmit: () => void
  labelledBy?: string
  describedBy?: string
}>) {
  // The editor owns the text once mounted; a new value comes with a new key.
  const [initialConfig] = useState(() => ({
    namespace: "t3code-prompt",
    nodes: [PromptFieldNode, SkillNode],
    editorState: () => $loadTemplate(value),
    onError: (error: Error) => {
      throw error
    }
  }))
  return (
    <LexicalComposer initialConfig={initialConfig}>
      <div className="relative">
        <PlainTextPlugin
          contentEditable={
            <ContentEditable
              aria-labelledby={labelledBy}
              aria-describedby={describedBy}
              spellCheck={false}
              className="focus-ring block min-h-40 w-full rounded-lg border border-(--field-line) bg-field px-3 py-2 text-body leading-7 whitespace-pre-wrap outline-none"
            />
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
      </div>
      <HistoryPlugin />
      <TokensPlugin />
      <FieldMenuPlugin />
      <SubmitPlugin onSubmit={onSubmit} />
      <OnChangePlugin
        ignoreSelectionChange
        onChange={(state) =>
          state.read(() => onChange(templateText($getRoot().getTextContent())))
        }
      />
    </LexicalComposer>
  )
}
