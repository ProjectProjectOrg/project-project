import { useAtomValue } from "@effect/atom-react"
import {
  BLOCK_ICONS,
  TagName,
  type BlockIconName,
  type LibraryColor,
  type TicketPriority
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import { ColorPicker } from "@pp/ui/color-picker"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { BlockIconGlyph } from "@pp/ui/editor/blocks/block-icon-glyph"
import { IconGridPicker } from "@pp/ui/icon-grid-picker"
import { ChevronDown, Plus, X } from "@pp/ui/icons"
import { Input } from "@pp/ui/input"
import { cn } from "@pp/ui/lib/utils"
import { Select, SelectTrigger } from "@pp/ui/select"
import { TextSwap } from "@pp/ui/text-swap"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import { useState, type ComponentProps, type ReactNode } from "react"

import { tagsFor, tagsRequest } from "@/features/tags/atoms/tags"
import { MetaRow } from "@/features/tickets/components/ticket-page/MetaRow"
import {
  PRIORITY_LABELS,
  PRIORITY_META,
  PRIORITY_ORDER
} from "@/features/tickets/lib/priorityMeta"
import { m } from "@/paraglide/messages"

import type { LibraryScope } from "../atoms/libraryScope"

const NO_PRIORITY = "none" as const

type CommitInputProps = Readonly<{
  value: string
  onCommit: (value: string) => void
  ariaLabel: string
  placeholder?: string
  maxLength?: number
  required?: boolean
  disabled?: boolean
  // title: the page's own name, edited in place in the title's type.
  variant?: "field" | "title"
  className?: string
}>

export function CommitInput({
  value,
  onCommit,
  ariaLabel,
  placeholder,
  maxLength,
  required = false,
  disabled = false,
  variant = "field",
  className
}: CommitInputProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const next = draft.trim()
    setDraft(null)
    if (required && next === "") return
    if (next !== value) onCommit(next)
  }
  return (
    <Input
      variant={variant === "title" ? "title" : "default"}
      size="sm"
      aria-label={ariaLabel}
      placeholder={placeholder}
      maxLength={maxLength}
      disabled={disabled}
      value={draft ?? value}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur()
        if (event.key === "Escape") {
          setDraft(null)
          event.currentTarget.blur()
        }
      }}
      className={className}
    />
  )
}

export function BlockIconPicker({
  value,
  color,
  onChange,
  disabled = false,
  triggerIcon,
  clear
}: Readonly<{
  value: BlockIconName | null
  color: LibraryColor
  onChange: (icon: BlockIconName) => void
  disabled?: boolean
  triggerIcon?: ReactNode
  clear?: ComponentProps<typeof IconGridPicker>["clear"]
}>) {
  return (
    <IconGridPicker
      value={value}
      options={BLOCK_ICONS}
      onChange={onChange}
      disabled={disabled}
      triggerLabel={m.templates_editor_icon_aria()}
      triggerIcon={
        triggerIcon ??
        (value !== null && <BlockIconGlyph icon={value} color={color} />)
      }
      optionLabel={(name) => m.templates_editor_icon_option_aria({ name })}
      clear={clear}
      renderIcon={(name) => (
        <BlockIconGlyph icon={name} color={color} className="size-3.5" />
      )}
    />
  )
}

export function IconAndColorField({
  icon,
  color,
  onIcon,
  onColor,
  disabled = false,
  triggerIcon,
  iconClear
}: Readonly<{
  icon: BlockIconName | null
  color: LibraryColor
  onIcon: (icon: BlockIconName) => void
  onColor: (color: LibraryColor) => void
  disabled?: boolean
  triggerIcon?: ReactNode
  iconClear?: ComponentProps<typeof IconGridPicker>["clear"]
}>) {
  return (
    <div className="flex items-center gap-2">
      <BlockIconPicker
        value={icon}
        color={color}
        onChange={onIcon}
        disabled={disabled}
        triggerIcon={triggerIcon}
        clear={iconClear}
      />
      {disabled ? null : (
        <ColorPicker
          swatchLabel={(hex) => m.color_swatch_aria_label({ hex })}
          value={color}
          onChange={onColor}
          ariaLabel={m.templates_editor_color_aria()}
          clear={{
            label: m.templates_editor_color_clear(),
            onClear: () => onColor(null)
          }}
        />
      )}
    </div>
  )
}

function ChoiceTrigger({
  label,
  icon,
  ariaLabel
}: Readonly<{ label: string; icon?: ReactNode; ariaLabel: string }>) {
  return (
    <SelectTrigger
      aria-label={ariaLabel}
      render={
        <Button
          type="button"
          variant="ghost"
          tone="strong"
          size="sm"
          bleed="start"
        />
      }
    >
      <TextSwap className="gap-1" icon={icon}>
        {label}
      </TextSwap>
      <ChevronDown
        className="size-3.5 text-muted-foreground"
        strokeWidth={1.75}
      />
    </SelectTrigger>
  )
}

const noneLabel = () => m.templates_editor_none()

export function NullablePriorityField({
  value,
  onChange,
  disabled = false
}: Readonly<{
  value: TicketPriority | null
  onChange: (priority: TicketPriority | null) => void
  disabled?: boolean
}>) {
  const meta = value === null ? null : PRIORITY_META[value]
  const label = value === null ? noneLabel() : PRIORITY_LABELS[value]()
  const Icon = meta?.icon ?? null
  if (disabled)
    return (
      <span className="flex items-center gap-1.5 text-body text-muted-foreground">
        {Icon === null ? null : (
          <Icon
            className={cn("size-3.5", meta?.className)}
            strokeWidth={1.75}
          />
        )}
        {label}
      </span>
    )
  return (
    <Select
      items={[null, ...PRIORITY_ORDER].map((priority) => {
        const itemMeta = priority === null ? null : PRIORITY_META[priority]
        const ItemIcon = itemMeta?.icon ?? null
        const itemLabel =
          priority === null ? noneLabel() : PRIORITY_LABELS[priority]()
        return {
          value: priority ?? NO_PRIORITY,
          textValue: itemLabel,
          separated: priority === null,
          label: (
            <>
              {ItemIcon === null ? (
                <span className="size-4" aria-hidden />
              ) : (
                <ItemIcon
                  className={cn("size-4", itemMeta?.className)}
                  strokeWidth={1.75}
                />
              )}
              {itemLabel}
            </>
          )
        }
      })}
      value={value ?? NO_PRIORITY}
      onValueChange={(next) => onChange(next === NO_PRIORITY ? null : next)}
      contentProps={{ align: "start", className: "w-44" }}
    >
      <ChoiceTrigger
        label={label}
        ariaLabel={m.templates_editor_priority_aria({ label })}
        icon={
          Icon === null ? null : (
            <Icon
              className={cn("size-3.5", meta?.className)}
              strokeWidth={1.75}
            />
          )
        }
      />
    </Select>
  )
}

const isTagName = Schema.is(TagName)

function TagChips({
  tags,
  onRemove
}: Readonly<{
  tags: ReadonlyArray<TagName>
  onRemove: ((tag: TagName) => void) | null
}>) {
  return (
    <>
      {tags.map((tag) => (
        <span
          key={tag}
          className="inline-flex h-6 items-center gap-1 rounded-md bg-muted px-1.5 text-caption text-foreground"
        >
          {tag}
          {onRemove === null ? null : (
            <button
              type="button"
              aria-label={m.templates_editor_tag_remove_aria({ tag })}
              onClick={() => onRemove(tag)}
              className="text-muted-foreground transition-[color,scale] duration-100 hover:text-foreground active:scale-97"
            >
              <X className="size-3" strokeWidth={1.75} />
            </button>
          )}
        </span>
      ))}
    </>
  )
}

function ProjectTagPicker({
  orgSlug,
  slug,
  value,
  onChange
}: Readonly<{
  orgSlug: string
  slug: string
  value: ReadonlyArray<TagName>
  onChange: (tags: ReadonlyArray<TagName>) => void
}>) {
  const result = useAtomValue(tagsFor(tagsRequest(orgSlug, slug)))
  const selected = new Set(value)
  const names = AsyncResult.isSuccess(result)
    ? result.value.map((tag) => tag.name)
    : []
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="xs"
            bleed="start"
            leadingIcon={Plus}
            aria-label={m.templates_editor_tag_add()}
          >
            {m.templates_editor_tag_add()}
          </Button>
        }
      />
      <DropdownMenuContent align="start" sideOffset={6} className="w-48">
        {names.length === 0 ? (
          <p className="px-2 py-1.5 text-caption text-muted-foreground">
            {m.templates_editor_tags_empty()}
          </p>
        ) : (
          names.map((name) => (
            <DropdownMenuCheckboxItem
              key={name}
              checked={selected.has(name)}
              onCheckedChange={(checked) =>
                onChange(
                  checked
                    ? [...value, name]
                    : value.filter((tag) => tag !== name)
                )
              }
            >
              {name}
            </DropdownMenuCheckboxItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function FreeTagInput({
  value,
  onChange
}: Readonly<{
  value: ReadonlyArray<TagName>
  onChange: (tags: ReadonlyArray<TagName>) => void
}>) {
  const [draft, setDraft] = useState("")
  const next = draft.trim().toLowerCase()
  const invalid = next !== "" && !isTagName(next)
  return (
    <Input
      size="sm"
      aria-label={m.templates_editor_tag_add()}
      aria-invalid={invalid}
      placeholder={m.templates_editor_tag_add()}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || next === "" || !isTagName(next)) return
        event.preventDefault()
        if (!value.includes(next)) onChange([...value, next])
        setDraft("")
      }}
      className="w-32"
    />
  )
}

export function TemplateTagsField({
  scope,
  value,
  onChange,
  disabled = false
}: Readonly<{
  scope: LibraryScope
  value: ReadonlyArray<TagName>
  onChange: (tags: ReadonlyArray<TagName>) => void
  disabled?: boolean
}>) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {value.length === 0 && disabled ? (
        <span className="text-body text-muted-foreground">{noneLabel()}</span>
      ) : null}
      <TagChips
        tags={value}
        onRemove={
          disabled
            ? null
            : (tag) => onChange(value.filter((entry) => entry !== tag))
        }
      />
      {disabled ? null : scope.layer === "project" ? (
        <ProjectTagPicker
          orgSlug={scope.req.params.orgSlug}
          slug={scope.req.params.slug}
          value={value}
          onChange={onChange}
        />
      ) : (
        <FreeTagInput value={value} onChange={onChange} />
      )}
    </div>
  )
}

export const MUTED_VALUE_CLASS = "text-body text-muted-foreground"

export function AsideGroup({
  heading,
  children
}: Readonly<{ heading?: string; children: ReactNode }>) {
  return (
    <section className="flex flex-col gap-4 border-t border-border/60 pt-4 first:border-t-0 first:pt-0 empty:hidden">
      {heading === undefined ? null : (
        <h3 className="text-caption font-semibold">{heading}</h3>
      )}
      {children}
    </section>
  )
}

export function DefinitionFields({
  entry,
  editable,
  patch
}: Readonly<{
  entry: Readonly<{
    icon: BlockIconName
    color: LibraryColor
    description: string
  }>
  editable: boolean
  patch: (
    update: Readonly<{
      icon?: BlockIconName
      color?: LibraryColor
      description?: string
    }>
  ) => void
}>) {
  return (
    <AsideGroup>
      <MetaRow label={m.templates_editor_icon_label()}>
        <IconAndColorField
          icon={entry.icon}
          color={entry.color}
          onIcon={(icon) => patch({ icon })}
          onColor={(color) => patch({ color })}
          disabled={!editable}
        />
      </MetaRow>
      <MetaRow label={m.templates_editor_description_label()}>
        {editable ? (
          <CommitInput
            value={entry.description}
            onCommit={(description) => patch({ description })}
            ariaLabel={m.templates_editor_description_label()}
            placeholder={m.templates_editor_description_placeholder()}
            maxLength={200}
          />
        ) : (
          <span className={MUTED_VALUE_CLASS}>
            {entry.description === ""
              ? m.templates_editor_none()
              : entry.description}
          </span>
        )}
      </MetaRow>
    </AsideGroup>
  )
}
