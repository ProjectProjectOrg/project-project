import type { TicketTarget } from "@pp/editor-schema/figma/figma-node"
import { isPaperDesignUrl } from "@pp/editor-schema/paper/paper-url"
import {
  attachmentSrc,
  attachmentViewParams,
  BLOCK_ICONS,
  parseFigmaUrl,
  parseAttachmentUrl,
  parseMentionHref,
  parseTicketBlocks,
  serializeTicketBlocks,
  stripHints,
  TicketBlockSegment
} from "@pp/shared"
import * as Predicate from "effect/Predicate"
import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  use,
  useContext,
  useId,
  type ComponentProps,
  type ReactNode
} from "react"
import ReactMarkdown from "react-markdown"

import { AttachmentChip } from "../components/attachment-chip"
import { Checkbox } from "../components/checkbox"
import {
  ATTACHMENT_IMAGE_CLASS,
  attachmentWidthStyle
} from "../editor/attachment-image-style"
import { markdownPlugins } from "../editor/markdown-parser"
import { cn } from "../lib/utils"
import {
  blankBlockHeading,
  blockChrome,
  useBlockLookup
} from "./blocks/block-chrome"
import { BlockFrame } from "./blocks/block-frame"
import { BlockIconGlyph } from "./blocks/block-icon-glyph"
import type { EditorBlocks } from "./blocks/editor-blocks"
import {
  SourceRemovedNote,
  SyncedActions,
  SyncedChip,
  syncedChipLabel
} from "./blocks/synced-block"
import {
  splitLeadingHeading,
  SyncedView,
  syncedView,
  toggleTaskAtLine
} from "./blocks/synced-content"
import { previewableUrl } from "./links/link-preview-url"
import { PreviewLink } from "./links/preview-link"
import { MarkdownCodeBlock } from "./markdown-code-block"
import { FigmaTargetContext, MarkdownFigma } from "./markdown-figma"
import {
  allowMentionUrls,
  attachmentLabel,
  containsImage,
  linkReferenceDefinitions,
  plainText,
  taskLineOf,
  withEmptyTaskItems
} from "./markdown-text"
import { markLoneTicketLinks } from "./mentions/lone-ticket-links"
import { MentionChip } from "./mentions/mention-chip"
import { m } from "./messages"
import { PaperChip } from "./paper/paper-chip"

const linkedAttachmentContent: (
  children: ReactNode,
  morphId: string
) => ReactNode = (children, morphId) =>
  Children.map(children, (child, index) => {
    if (
      !isValidElement<{ src?: string; alt?: string; children?: ReactNode }>(
        child
      )
    )
      return child
    const { src, alt, children: nested } = child.props
    const id = `${morphId}-${index}`
    if (
      src &&
      parseAttachmentUrl(src) &&
      attachmentViewParams(src).density === "compact"
    ) {
      return (
        <AttachmentChip
          variant="linked"
          url={attachmentSrc(src)}
          alt={alt ?? ""}
          filename={alt ?? ""}
          kind="image"
          morphId={id}
          downloadLabel={m.editor_attachment_download()}
        />
      )
    }
    return nested === undefined
      ? child
      : cloneElement(child, {}, linkedAttachmentContent(nested, id))
  })

export type MarkdownBlocks = "frame" | "flat"

const LinkReferencesContext = createContext("")

export type MarkdownSize = "default" | "compact" | "reading"

export function Markdown({
  children,
  className,
  blocks = "frame",
  size = "default",
  figmaTarget = null,
  hideHints = false,
  onChange,
  sectionEditor
}: Readonly<{
  children: string
  className?: string
  blocks?: MarkdownBlocks
  size?: MarkdownSize
  figmaTarget?: TicketTarget | null
  hideHints?: boolean
  onChange?: (markdown: string) => void
  sectionEditor?: EditorBlocks
}>) {
  const morphId = useId()
  const segments = parseTicketBlocks(children)
  const framed =
    blocks === "frame" && segments.some(TicketBlockSegment.$is("block"))
  const references =
    segments.length > 1 ? linkReferenceDefinitions(children) : ""
  return (
    <FigmaTargetContext value={figmaTarget}>
      <LinkReferencesContext.Provider value={references}>
        <div
          className={cn(
            "prose-md",
            size === "compact" && "prose-compact",
            size === "reading" && "prose-reading",
            framed && "block-gutter",
            className
          )}
        >
          {segments.map((segment, index) => {
            const id = `${morphId}-${index}`
            const plain = TicketBlockSegment.$is("markdown")(segment)
            const text = plain ? segment.text : segment.content
            const display = hideHints && !plain ? stripHints(text) : text
            const replace =
              onChange &&
              ((replacement: TicketBlockSegment) =>
                onChange(
                  serializeTicketBlocks(segments.with(index, replacement))
                ))
            const toggle =
              replace &&
              ((source: string, line: number) => {
                const next = toggleTaskAtLine(source, line)
                if (next === source) return
                replace(
                  plain
                    ? TicketBlockSegment.markdown({ text: next })
                    : TicketBlockSegment.block({ ...segment, content: next })
                )
              })
            const toggleLine = toggle && ((line: number) => toggle(text, line))
            if (plain || !framed)
              return (
                <MarkdownSegment
                  // oxlint-disable-next-line react/no-array-index-key -- a segment is its place in the text; edits write back to that place
                  key={index}
                  text={display}
                  morphId={id}
                  onToggleTask={toggleLine}
                />
              )
            if (segment.sync === true)
              return (
                <SyncedMarkdownBlock
                  // oxlint-disable-next-line react/no-array-index-key -- a segment is its place in the text; edits write back to that place
                  key={index}
                  blockType={segment.type}
                  snapshot={segment.content}
                  morphId={id}
                  onToggleTask={toggle}
                  sectionEditor={sectionEditor}
                  onDetach={
                    replace &&
                    ((content) =>
                      replace(
                        TicketBlockSegment.block({
                          type: segment.type,
                          content
                        })
                      ))
                  }
                />
              )
            const heading = blankBlockHeading(display)
            return (
              <BlockFrame
                // oxlint-disable-next-line react/no-array-index-key -- a segment is its place in the text; edits write back to that place
                key={index}
                blockType={segment.type}
                blank={heading !== null}
              >
                {heading === "" ? null : (
                  <MarkdownSegment
                    text={heading ?? display}
                    morphId={id}
                    onToggleTask={toggleLine}
                  />
                )}
              </BlockFrame>
            )
          })}
        </div>
      </LinkReferencesContext.Provider>
    </FigmaTargetContext>
  )
}

function SyncedMarkdownBlock({
  blockType,
  snapshot,
  morphId,
  onToggleTask,
  sectionEditor,
  onDetach
}: Readonly<{
  blockType: string
  snapshot: string
  morphId: string
  onToggleTask?: (content: string, line: number) => void
  sectionEditor?: EditorBlocks
  onDetach?: (content: string) => void
}>) {
  const lookup = useBlockLookup()
  const view = syncedView(lookup, blockType, snapshot, "synced")
  if (SyncedView.$is("removed")(view)) {
    const { heading, rest } = splitLeadingHeading(view.content)
    return (
      <BlockFrame blockType={blockType}>
        {heading !== null && (
          <MarkdownSegment text={heading} morphId={`${morphId}-heading`} />
        )}
        <SourceRemovedNote />
        <MarkdownSegment text={rest} morphId={morphId} />
      </BlockFrame>
    )
  }
  const origin = blockChrome(blockType, lookup).origin ?? "org"
  return (
    <BlockFrame blockType={blockType} sync>
      <MarkdownSegment
        text={view.content}
        morphId={morphId}
        onToggleTask={
          onToggleTask && ((line) => onToggleTask(view.content, line))
        }
      />
      <SyncedChip label={syncedChipLabel("synced", origin)}>
        {sectionEditor && onDetach && (
          <SyncedActions
            blocks={sectionEditor}
            definition={view.definition}
            mode="synced"
            onDetach={() => onDetach(view.content)}
          />
        )}
      </SyncedChip>
    </BlockFrame>
  )
}

const TaskItemContext = createContext<string | undefined>(undefined)

// A task list's checkbox, named by its item. Read-only, it shows the
// item's state without being a stop on the way through the text.
function TaskCheckbox(
  props: Readonly<ComponentProps<typeof Checkbox> & { readOnly: boolean }>
) {
  return (
    <Checkbox
      {...props}
      aria-labelledby={use(TaskItemContext)}
      tabIndex={props.readOnly ? -1 : undefined}
    />
  )
}

export function MarkdownSegment({
  text,
  morphId: attachmentId,
  references: explicitReferences,
  onToggleTask
}: Readonly<{
  text: string
  morphId: string
  references?: string
  onToggleTask?: (line: number) => void
}>) {
  const contextReferences = useContext(LinkReferencesContext)
  const references = explicitReferences ?? contextReferences
  const body = withEmptyTaskItems(text)
  return (
    <ReactMarkdown
      remarkPlugins={markdownPlugins}
      rehypePlugins={[markLoneTicketLinks]}
      urlTransform={allowMentionUrls}
      components={{
        pre: MarkdownCodeBlock,
        table: ({ node: _node, ...rest }) => (
          <div className="lexical-table-scroll">
            <table {...rest} />
          </div>
        ),
        // A callout (callout-node.ts) shows its icon, as in the editor.
        div: ({ node, children, ...rest }) => {
          const icon = BLOCK_ICONS.find(
            (name) => name === node?.properties.dataIcon
          )
          return (
            <div {...rest}>
              {icon !== undefined && (
                <span data-callout-icon>
                  <BlockIconGlyph icon={icon} />
                </span>
              )}
              {children}
            </div>
          )
        },
        // A paragraph that is only a ticket holds its row, a block.
        p: ({ node, ...rest }) =>
          node?.properties.dataTicketRow === true ? (
            <div {...rest} />
          ) : (
            <p {...rest} />
          ),
        li: ({ node, ...rest }) => {
          // A task's checkbox is named by its item's text.
          const id = `${attachmentId}-task-${node?.position?.start.line}`
          return (
            <TaskItemContext value={id}>
              <li
                {...rest}
                id={rest.className === "task-list-item" ? id : undefined}
                data-task-line={
                  onToggleTask === undefined
                    ? undefined
                    : node?.position?.start.line
                }
              />
            </TaskItemContext>
          )
        },
        input: ({ node: _node, type, checked, ...rest }) =>
          type === "checkbox" ? (
            <TaskCheckbox
              checked={checked === true}
              readOnly={onToggleTask === undefined}
              onCheckedChange={(_checked, details) => {
                if (!(details.event.target instanceof Element)) return
                const line = taskLineOf(details.event.target)
                if (line !== null) onToggleTask?.(line)
              }}
            />
          ) : (
            <input {...rest} type={type} checked={checked} />
          ),
        a: ({ href, children: linkChildren, node, ...rest }) => {
          if (
            href &&
            parseAttachmentUrl(href) &&
            attachmentViewParams(href).density === "compact"
          ) {
            const label = attachmentLabel(linkChildren)
            return (
              <AttachmentChip
                url={attachmentSrc(href)}
                alt={label}
                filename={label}
                kind="file"
                morphId={`${attachmentId}-${node?.position?.start.offset}`}
                downloadLabel={m.editor_attachment_download()}
              />
            )
          }
          const figma = href ? parseFigmaUrl(href) : null
          if (href && figma)
            return (
              <MarkdownFigma
                href={href}
                reference={figma}
                label={plainText(linkChildren) ?? ""}
                morphId={`${attachmentId}-${node?.position?.start.offset}`}
              />
            )
          if (href && isPaperDesignUrl(href))
            return (
              <PaperChip url={href} label={plainText(linkChildren) ?? ""} />
            )
          const ref = href ? parseMentionHref(href) : null
          const previewUrl = ref ? null : previewableUrl(href)
          if (
            href !== undefined &&
            previewUrl !== null &&
            !containsImage(linkChildren)
          ) {
            return (
              <PreviewLink
                href={href}
                url={previewUrl}
                label={plainText(linkChildren)}
                target="_blank"
                rel="noreferrer"
                {...rest}
              >
                {linkChildren}
              </PreviewLink>
            )
          }
          if (!ref) {
            return (
              <a href={href} target="_blank" rel="noreferrer" {...rest}>
                {linkedAttachmentContent(
                  linkChildren,
                  `${attachmentId}-${node?.position?.start.offset}`
                )}
              </a>
            )
          }
          const label = Predicate.isString(linkChildren) ? linkChildren : ref.id
          return (
            <MentionChip
              type={ref.type}
              id={ref.id}
              label={label}
              layout={
                node?.properties.dataTicketRow === true ? "row" : "inline"
              }
            />
          )
        },
        img: ({ src: url, alt, node, ...rest }) => {
          if (
            url &&
            parseAttachmentUrl(url) &&
            attachmentViewParams(url).density === "compact"
          ) {
            return (
              <AttachmentChip
                url={attachmentSrc(url)}
                alt={alt ?? ""}
                filename={alt ?? ""}
                kind="image"
                morphId={`${attachmentId}-${node?.position?.start.offset}`}
                downloadLabel={m.editor_attachment_download()}
              />
            )
          }
          const width = url ? attachmentViewParams(url).width : null
          return (
            <img
              src={url}
              alt={alt ?? ""}
              loading="lazy"
              decoding="async"
              style={attachmentWidthStyle(width)}
              className={cn("my-2", ATTACHMENT_IMAGE_CLASS)}
              {...rest}
            />
          )
        }
      }}
    >
      {references === "" ? body : `${body}\n\n${references}`}
    </ReactMarkdown>
  )
}
