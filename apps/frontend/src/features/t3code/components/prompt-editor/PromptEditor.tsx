import { LexicalComposer } from "@lexical/react/LexicalComposer"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { ContentEditable } from "@lexical/react/LexicalContentEditable"
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary"
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin"
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin"
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin"
import {
  T3CODE_PROMPT_FIELDS,
  type T3CodePromptField,
  type T3CodePromptValues
} from "@pp/shared"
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
  type ElementNode,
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
  PromptFieldNode,
  PromptFieldValues
} from "./PromptFieldNode"
import { $createSkillNode, SkillNode } from "./SkillNode"

// Without a space after a line-ending chip, the caret takes the chip's height.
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

export const templateText = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n")

const INSTRUCTIONS = /\{\{\s*instructions\s*\}\}/

const $appendLines = (paragraph: ElementNode, text: string) =>
  text.split("\n").forEach((line, index) => {
    if (index > 0) paragraph.append($createLineBreakNode())
    paragraph.append(...nodesFor(line))
  })

const $loadTemplate = (template: string) => {
  const root = $getRoot()
  root.clear()
  const paragraph = $createParagraphNode()
  $appendLines(paragraph, template)
  root.append(paragraph)
}

export const $loadForStart = (template: string) => {
  const root = $getRoot()
  root.clear()
  const paragraph = $createParagraphNode()
  root.append(paragraph)
  const match = INSTRUCTIONS.exec(template)
  if (match === null) {
    $appendLines(paragraph, template)
    paragraph.selectEnd()
    return
  }
  $appendLines(paragraph, template.slice(0, match.index))
  const caretAfter = paragraph.getLastChild()
  $appendLines(paragraph, template.slice(match.index + match[0].length))
  if (caretAfter === null) paragraph.selectStart()
  else if ($isTextNode(caretAfter)) caretAfter.select()
  else caretAfter.selectNext(0, 0)
}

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

const fieldGroups = (
  fields: ReadonlyArray<T3CodePromptField>,
  query: string
) => {
  const needle = query.toLowerCase()
  return [
    {
      label: m.t3code_prompt_fields_label(),
      entries: fields.flatMap((field) => {
        const label = promptFieldLabel(field)
        return field.includes(needle) || label.toLowerCase().includes(needle)
          ? [{ key: field, label, icon: FIELD_ICONS[field] }]
          : []
      })
    }
  ] satisfies ReadonlyArray<SlashMenuGroup>
}

const isField = (key: string): key is T3CodePromptField =>
  T3CODE_PROMPT_FIELDS.some((field) => field === key)

const fieldPreview = (values: T3CodePromptValues, key: string) => {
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
          {values[key]}
        </p>
      </div>
    </SlashMenuEntryPreview>
  )
}

function FieldMenuPlugin({
  fields,
  values
}: Readonly<{
  fields: ReadonlyArray<T3CodePromptField>
  values: T3CodePromptValues
}>) {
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
      groups={(query) => fieldGroups(fields, query)}
      onPick={onPick}
      showGroupLabels
      renderPreview={(key) => fieldPreview(values, key)}
      listLabel={m.t3code_prompt_fields_label()}
      empty={(query) => m.t3code_prompt_no_field({ query })}
      selectLabel={m.t3code_prompt_select()}
      keyLabels={keyLabels()}
    />
  )
}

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

function FocusPlugin() {
  const [editor] = useLexicalComposerContext()
  useEffect(() => editor.focus(), [editor])
  return null
}

function EditablePlugin({ editable }: Readonly<{ editable: boolean }>) {
  const [editor] = useLexicalComposerContext()
  useEffect(() => editor.setEditable(editable), [editor, editable])
  return null
}

const FIELDS_FOR_START = T3CODE_PROMPT_FIELDS.filter(
  (field) => field !== "instructions"
)

type PromptEditorProps = Readonly<{
  value: string
  onChange: (template: string) => void
  onSubmit: () => void
}> &
  (
    | Readonly<{
        variant: "settings"
        labelledBy?: string
        describedBy?: string
      }>
    | Readonly<{
        variant: "start"
        label: string
        placeholder?: string
        values: T3CodePromptValues | null
        editable: boolean
      }>
  )

export function PromptEditor(props: PromptEditorProps) {
  const { value, onChange, onSubmit } = props
  const start = props.variant === "start"
  const [initialConfig] = useState(() => ({
    namespace: "t3code-prompt",
    nodes: [PromptFieldNode, SkillNode],
    editorState: () => (start ? $loadForStart(value) : $loadTemplate(value)),
    onError: (error: Error) => {
      throw error
    }
  }))
  const values = start ? props.values : null
  return (
    <LexicalComposer initialConfig={initialConfig}>
      <PromptFieldValues value={values}>
        <div className="relative">
          <PlainTextPlugin
            contentEditable={
              start ? (
                <ContentEditable
                  aria-label={props.label}
                  spellCheck={false}
                  className="block min-h-24 w-full text-body leading-7 whitespace-pre-wrap outline-none"
                />
              ) : (
                <ContentEditable
                  aria-labelledby={props.labelledBy}
                  aria-describedby={props.describedBy}
                  spellCheck={false}
                  className="focus-ring block min-h-40 w-full rounded-lg border border-(--field-line) bg-field px-3 py-2 text-body leading-7 whitespace-pre-wrap outline-none"
                />
              )
            }
            placeholder={
              start && props.placeholder !== undefined ? (
                <p className="pointer-events-none absolute inset-x-0 top-0 text-body leading-7 text-muted-foreground">
                  {props.placeholder}
                </p>
              ) : null
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
        </div>
      </PromptFieldValues>
      <HistoryPlugin />
      <TokensPlugin />
      <FieldMenuPlugin
        fields={start ? FIELDS_FOR_START : T3CODE_PROMPT_FIELDS}
        values={values ?? samplePromptValues()}
      />
      <SubmitPlugin onSubmit={onSubmit} />
      {start ? (
        <>
          <FocusPlugin />
          <EditablePlugin editable={props.editable} />
        </>
      ) : null}
      <OnChangePlugin
        ignoreSelectionChange
        onChange={(state) =>
          state.read(() => onChange(templateText($getRoot().getTextContent())))
        }
      />
    </LexicalComposer>
  )
}
