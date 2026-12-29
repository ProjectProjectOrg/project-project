import { AutoFocusExtension } from "@lexical/extension"
import { HistoryExtension } from "@lexical/history"
import { AutoLinkExtension, ClickableLinkExtension } from "@lexical/link"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString,
  MdastShortcutsExtension
} from "@lexical/mdast"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { ContentEditable } from "@lexical/react/LexicalContentEditable"
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin"
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin"
import { mergeRegister } from "@lexical/utils"
import { yCollab } from "@lexical/y"
import { AttachmentExtension } from "@pp/editor-schema/attachments/attachment-extension"
import { TicketBlockMarkdownExtension } from "@pp/editor-schema/blocks/ticket-block-markdown"
import {
  DocNodesExtension,
  EditorNodesExtension
} from "@pp/editor-schema/doc-nodes"
import { NodeViewsExtension } from "@pp/editor-schema/node-views"
import { EMPTY_LAYER, resolveLibrary, type TicketId } from "@pp/shared"
import { useDebouncer } from "@tanstack/react-pacer"
import * as Effect from "effect/Effect"
import {
  configExtension,
  defineExtension,
  $createParagraphNode,
  $getRoot,
  type LexicalEditor as LexicalEditorType
} from "lexical"
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps
} from "react"
import { flushSync } from "react-dom"

import { BlockStartBackspaceExtension } from "../editor/block-start-backspace-extension"
import { CaretRevealPlugin } from "../editor/caret-reveal-plugin"
import { CaretSkipExtension } from "../editor/caret-skip-extension"
import { ChecklistClickExtension } from "../editor/checklist-click-extension"
import { ChecklistShortcutExtension } from "../editor/checklist-markdown"
import { CodeHighlightExtension } from "../editor/code-highlight"
import { CollabUndoStepsExtension } from "../editor/collab-undo-steps-extension"
import { DocBlocksExtension } from "../editor/doc-blocks/doc-blocks-extension"
import { DocLinksPlugin } from "../editor/doc-links-plugin"
import { FormattingToolbarPlugin } from "../editor/formatting-toolbar"
import { HorizontalRuleShortcutExtension } from "../editor/horizontal-rule"
import { InlineCodeExitExtension } from "../editor/inline-code-exit-extension"
import { CodeExitExtension } from "../editor/line-after"
import { LinePlaceholderPlugin } from "../editor/line-placeholder-plugin"
import { LinkPasteExtension } from "../editor/link-paste-extension"
import { ListTabExtension } from "../editor/list-tab-extension"
import { registerMarkdownPaste } from "../editor/markdown-paste"
import { SubmitShortcutPlugin } from "../editor/submit-shortcut-plugin"
import { editorTheme } from "../editor/theme"
import { cn } from "../lib/utils"
import { AttachmentView } from "./attachments/attachment-view"
import {
  AttachmentsPlugin,
  PendingUploadsPlugin
} from "./attachments/attachments-plugin"
import { HintExtension } from "./blocks/definition-mode"
import { hasBlockGutter, type EditorBlocks } from "./blocks/editor-blocks"
import { EditorBlocksProvider } from "./blocks/editor-blocks-context"
import { SyncedBlockView } from "./blocks/synced-block-view"
import { TicketBlocksPlugins } from "./blocks/ticket-blocks-plugins"
import { CalloutEditingExtension } from "./callout-editing-extension"
import { CodeLanguagePlugin } from "./code-language-plugin"
import { DetailsEditingExtension } from "./details-editing-extension"
import {
  AUTO_LINK_MATCHERS,
  type AttachmentsTarget
} from "./editor-transformers"
import { ExtensionComposer } from "./extension-composer"
import { FigmaPlugin } from "./figma/figma-plugin"
import { FigmaView } from "./figma/figma-view"
import { FootnoteEditingExtension } from "./footnote-editing-extension"
import { formattingToolbarLabels } from "./formatting-toolbar-labels"
import { HeadingAnchorsExtension } from "./heading-anchors-extension"
import { ImageView } from "./image-view"
import { LinkFaviconsPlugin } from "./links/link-favicons-plugin"
import { MakeTicketPlugin } from "./make-ticket-plugin"
import type { MarkdownSize } from "./markdown"
import { MentionView } from "./mentions/mention-view"
import { MentionsPlugin } from "./mentions/mentions-plugin"
import { TicketListNodeView } from "./mentions/ticket-list-view"
import { TicketPastePlugin } from "./mentions/ticket-paste-plugin"
import { m } from "./messages"
import { PaperPlugin } from "./paper/paper-plugin"
import { PaperView } from "./paper/paper-view"
import {
  createCoalescedSaveQueue,
  nextMarkdownChange,
  type SaveStatus
} from "./save-queue"
import { SlashMenuPlugin } from "./slash-menu/slash-menu-plugin"

const DRAFT_EXPORT_MS = 200
const HAS_TEXT = /\S/

function $hasText() {
  return $getRoot()
    .getChildren()
    .some((child) => HAS_TEXT.test(child.getTextContent()))
}

const NO_LIBRARY = resolveLibrary(
  { org: EMPTY_LAYER, project: null },
  false,
  EMPTY_LAYER
)

export interface LexicalEditorProps {
  markdown: string
  onChange?: (markdown: string) => Promise<void> | void
  onDraftChange?: (markdown: string) => void
  onSubmit?: () => void
  onStatusChange?: (status: SaveStatus) => void
  // True while an attachment is uploading or failed, so it isn't in the markdown yet.
  onUploadsPendingChange?: (pending: boolean) => void
  debounceMs?: number
  className?: string
  placeholder?: string
  autoFocus?: boolean | "start"
  compact?: boolean
  size?: MarkdownSize
  attachments?: AttachmentsTarget
  blocks?: EditorBlocks
  editorRef?: ComponentProps<typeof EditorRefPlugin>["editorRef"]
  editable?: boolean
  collab?: Parameters<typeof yCollab>[0]
  // A handle on each block to add, drag and change it, and Escape to select
  // blocks: a doc's editing, not a ticket's.
  blockHandles?: boolean
  // Turns a line into a ticket ("Make ticket" in the toolbar, or the app's
  // hotkey for it, which `shortcut` names for the tooltip): the app creates
  // it from the title and gives back its id, or null.
  makeTicket?: Readonly<{
    create: (title: string) => Promise<TicketId | null>
    shortcut: string
  }>
}

function LinkBlurActivationPlugin() {
  const [editor] = useLexicalComposerContext()

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const root = editor.getRootElement()
      if (root === null || event.button > 1) return
      if (!(event.target instanceof Element)) return
      const link = event.target.closest("a.lexical-link")
      if (!link || !root.contains(link)) return
      if (root.contains(document.activeElement)) return
      event.preventDefault()
    }
    return editor.registerRootListener((root, previous) => {
      previous?.removeEventListener("pointerdown", handlePointerDown)
      root?.addEventListener("pointerdown", handlePointerDown)
    })
  }, [editor])

  return null
}

const LONG_DOC_BLOCKS = 200

function LongDocPlugin() {
  const [editor] = useLexicalComposerContext()

  useEffect(() => {
    const mark = () => {
      const root = editor.getRootElement()
      if (root === null) return
      const long = editor
        .getEditorState()
        .read(() => $getRoot().getChildrenSize() > LONG_DOC_BLOCKS)
      if (long !== root.hasAttribute("data-long-doc"))
        root.toggleAttribute("data-long-doc", long)
    }
    mark()
    return mergeRegister(
      editor.registerRootListener(mark),
      editor.registerUpdateListener(mark)
    )
  }, [editor])

  return null
}

function EditablePlugin({ editable }: Readonly<{ editable: boolean }>) {
  const [editor] = useLexicalComposerContext()

  useLayoutEffect(() => {
    editor.setEditable(editable)
  }, [editor, editable])

  return null
}

export const bodyEditorExtension = ({
  markdown,
  collab,
  editable,
  autoFocus,
  uploads,
  blockHandles,
  mode
}: Readonly<{
  markdown: string
  collab: LexicalEditorProps["collab"]
  editable: boolean
  autoFocus: NonNullable<LexicalEditorProps["autoFocus"]>
  uploads: boolean
  blockHandles: boolean
  mode: EditorBlocks["mode"] | undefined
}>) =>
  defineExtension({
    name: "@pp/body-editor",
    namespace: "ProjectBody",
    theme: editorTheme,
    editable,
    register: registerMarkdownPaste,
    onError: (error) => {
      Effect.runFork(Effect.logError("[Lexical]", error))
    },
    $initialEditorState: collab
      ? null
      : () => {
          $convertFromMarkdownString(markdown)
          const root = $getRoot()
          const last = root.getLastChild()
          if (!last || last.getType() !== "paragraph") {
            root.append($createParagraphNode())
          }
        },
    dependencies: [
      collab ? DocNodesExtension : EditorNodesExtension,
      configExtension(NodeViewsExtension, {
        attachment: (node) => <AttachmentView node={node} />,
        figma: (node) => <FigmaView node={node} />,
        image: (node) => <ImageView node={node} />,
        mention: (node) => <MentionView node={node} />,
        paper: (node) => <PaperView node={node} />,
        syncedBlock: (node) => <SyncedBlockView node={node} />,
        ticketList: (node) => <TicketListNodeView node={node} />
      }),
      collab ? yCollab(collab) : HistoryExtension,
      ...(collab ? [CollabUndoStepsExtension] : []),
      ...(blockHandles ? [DocBlocksExtension] : []),
      CalloutEditingExtension,
      DetailsEditingExtension,
      FootnoteEditingExtension,
      HeadingAnchorsExtension,
      ChecklistClickExtension,
      ChecklistShortcutExtension,
      MdastShortcutsExtension,
      ListTabExtension,
      InlineCodeExitExtension,
      BlockStartBackspaceExtension,
      CodeExitExtension,
      CaretSkipExtension,
      LinkPasteExtension,
      configExtension(ClickableLinkExtension, {
        newTab: true,
        disabled: false
      }),
      configExtension(AutoLinkExtension, {
        matchers: AUTO_LINK_MATCHERS
      }),
      CodeHighlightExtension,
      HorizontalRuleShortcutExtension,
      mode === "definition"
        ? HintExtension
        : configExtension(TicketBlockMarkdownExtension, {
            emptyAsReference: mode === "template"
          }),
      ...(uploads ? [AttachmentExtension] : []),
      configExtension(AutoFocusExtension, {
        defaultSelection: autoFocus === "start" ? "rootStart" : "rootEnd",
        disabled: autoFocus === false
      })
    ]
  })

export function LexicalEditor({
  markdown,
  onChange,
  onDraftChange,
  onSubmit,
  onStatusChange,
  onUploadsPendingChange,
  debounceMs = 600,
  className,
  placeholder = m.editor_placeholder(),
  autoFocus = false,
  compact = false,
  size = "default",
  attachments,
  blocks,
  editorRef,
  editable = true,
  collab,
  makeTicket,
  blockHandles = false
}: LexicalEditorProps) {
  const [extension] = useState(() =>
    bodyEditorExtension({
      markdown,
      collab,
      editable,
      autoFocus,
      uploads: attachments !== undefined,
      blockHandles,
      mode: blocks?.mode
    })
  )

  const liveRef = useRef(markdown)
  const onChangeRef = useRef(onChange)
  const onDraftChangeRef = useRef(onDraftChange)
  const onStatusChangeRef = useRef(onStatusChange)
  const onSubmitRef = useRef(onSubmit)
  const scheduleRef = useRef<() => void>(() => {})
  const editorInstanceRef = useRef<LexicalEditorType | null>(null)
  onChangeRef.current = onChange
  onDraftChangeRef.current = onDraftChange
  onStatusChangeRef.current = onStatusChange
  onSubmitRef.current = onSubmit

  const exportPendingRef = useRef(false)
  const unsavedRef = useRef(false)
  const queueStatusRef = useRef<SaveStatus>("idle")
  const shownStatusRef = useRef<SaveStatus>("idle")

  function showStatus() {
    const next =
      exportPendingRef.current || unsavedRef.current
        ? "dirty"
        : queueStatusRef.current
    if (next === shownStatusRef.current) return
    shownStatusRef.current = next
    onStatusChangeRef.current?.(next)
  }

  const saveQueueRef = useRef<ReturnType<
    typeof createCoalescedSaveQueue<string>
  > | null>(null)
  if (saveQueueRef.current === null) {
    saveQueueRef.current = createCoalescedSaveQueue({
      save: (next) => onChangeRef.current?.(next),
      schedule: () => scheduleRef.current(),
      onStatus: (status) => {
        if (status === "saving") unsavedRef.current = false
        queueStatusRef.current = status
        showStatus()
      },
      onError: (error) => {
        Effect.runFork(Effect.logError("[LexicalEditor] save failed", error))
      }
    })
  }
  const saveQueue = saveQueueRef.current

  const exportDebouncer = useDebouncer(() => exportDraft(), {
    wait: DRAFT_EXPORT_MS
  })

  function exportDraft() {
    exportDebouncer.cancel()
    const editor = editorInstanceRef.current
    if (!exportPendingRef.current || editor === null) return
    exportPendingRef.current = false
    const next = editor
      .getEditorState()
      .read(() => $convertToMarkdownString(), { editor })
    const changed = nextMarkdownChange(liveRef.current, next)
    if (changed !== null) {
      liveRef.current = changed
      unsavedRef.current = true
      saveQueue.enqueue(changed)
      onDraftChangeRef.current?.(changed)
    }
    showStatus()
  }

  const saveDebouncer = useDebouncer(
    () => {
      exportDraft()
      void saveQueue.flush()
    },
    {
      wait: debounceMs,
      onUnmount: (d) => {
        d.cancel()
        exportDraft()
        saveQueue.unmount()
      }
    }
  )
  scheduleRef.current = () => saveDebouncer.maybeExecute()

  const [submit] = useState(() => () => onSubmitRef.current?.())
  const flushDraft = useEffectEvent(exportDraft)

  const wrapperRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const wrapper = wrapperRef.current
    const content = wrapper?.querySelector<HTMLElement>(".lexical-content")
    if (!wrapper || !content) return undefined
    content.spellcheck = false
    const focusIn = () => {
      content.spellcheck = true
    }
    const focusOut = () => {
      content.spellcheck = false
      flushDraft()
    }
    const submitShortcut = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || (!event.metaKey && !event.ctrlKey)) return
      if (!(event.target instanceof Node) || !wrapper.contains(event.target))
        return
      flushSync(flushDraft)
    }
    wrapper.addEventListener("focusin", focusIn)
    wrapper.addEventListener("focusout", focusOut)
    window.addEventListener("keydown", submitShortcut, true)
    return () => {
      wrapper.removeEventListener("focusin", focusIn)
      wrapper.removeEventListener("focusout", focusOut)
      window.removeEventListener("keydown", submitShortcut, true)
    }
  }, [])

  const submitHint = useId()
  const figmaOrgSlug = attachments?.orgSlug
  const figmaProjectSlug = attachments?.slug
  const figmaTicketId = attachments?.ticketId ?? undefined
  const figmaTarget = useMemo(
    () =>
      figmaOrgSlug === undefined ||
      figmaProjectSlug === undefined ||
      figmaTicketId === undefined
        ? null
        : {
            orgSlug: figmaOrgSlug,
            slug: figmaProjectSlug,
            ticketId: figmaTicketId
          },
    [figmaOrgSlug, figmaProjectSlug, figmaTicketId]
  )

  return (
    <div
      ref={wrapperRef}
      // With sections, their icon and handle sit inside each section, at
      // the start of its first line, not in the margin: nothing sticks out
      // of a hovered section.
      data-block-rail-inset={hasBlockGutter(blocks) ? "" : undefined}
      className={cn(
        "group/editing prose-md",
        size === "compact" && "prose-compact",
        size === "reading" && "prose-reading",
        hasBlockGutter(blocks) && "block-gutter",
        className
      )}
    >
      <EditorBlocksProvider blocks={blocks}>
        <ExtensionComposer extension={extension}>
          <div className="relative">
            <ContentEditable
              className={cn(
                "lexical-content outline-none",
                compact ? "min-h-[1.5rem]" : "min-h-[8rem]"
              )}
              aria-label={editable ? placeholder : undefined}
              aria-describedby={onSubmit === undefined ? undefined : submitHint}
              aria-placeholder={placeholder}
              placeholder={
                <div
                  data-slot="editor-placeholder"
                  className="pointer-events-none absolute top-0 left-0 text-muted-foreground select-none"
                >
                  {placeholder}
                </div>
              }
            />
          </div>
          {editorRef !== undefined ? (
            <EditorRefPlugin editorRef={editorRef} />
          ) : null}
          <MentionsPlugin />
          <DocLinksPlugin />
          <TicketPastePlugin />
          {makeTicket !== undefined && (
            <MakeTicketPlugin create={makeTicket.create} />
          )}
          <FigmaPlugin request={figmaTarget} />
          <PaperPlugin />
          {attachments !== undefined && attachments.uploadsEnabled ? (
            <AttachmentsPlugin
              orgSlug={attachments.orgSlug}
              slug={attachments.slug}
              docSpace={attachments.docSpace}
              density={attachments.density ?? "rich"}
            />
          ) : null}
          {onUploadsPendingChange !== undefined ? (
            <PendingUploadsPlugin onChange={onUploadsPendingChange} />
          ) : null}
          {onSubmit !== undefined ? (
            <>
              <SubmitShortcutPlugin onSubmit={submit} />
              <span id={submitHint} className="sr-only">
                {m.editor_submit_hint()}
              </span>
            </>
          ) : null}
          <EditablePlugin editable={editable} />
          {editable && (
            <FormattingToolbarPlugin
              labels={formattingToolbarLabels()}
              makeTicketShortcut={makeTicket?.shortcut ?? null}
            />
          )}
          <LinkBlurActivationPlugin />
          <CaretRevealPlugin />
          <LongDocPlugin />
          <CodeLanguagePlugin />
          <LinkFaviconsPlugin />
          {compact ? null : (
            <LinePlaceholderPlugin placeholder={m.editor_line_placeholder()} />
          )}
          {blocks !== undefined ? (
            <TicketBlocksPlugins blocks={blocks} />
          ) : (
            <SlashMenuPlugin
              library={NO_LIBRARY}
              ticketType={null}
              mode="basic"
            />
          )}
          {collab === undefined ? (
            <OnChangePlugin
              onChange={(editorState, editor) => {
                editorInstanceRef.current = editor
                exportPendingRef.current = true
                const blank = editorState.read(() => !$hasText(), { editor })
                if (blank || !HAS_TEXT.test(liveRef.current)) exportDraft()
                else if (onDraftChangeRef.current !== undefined)
                  exportDebouncer.maybeExecute()
                showStatus()
                scheduleRef.current()
              }}
              ignoreSelectionChange
            />
          ) : null}
        </ExtensionComposer>
      </EditorBlocksProvider>
    </div>
  )
}
