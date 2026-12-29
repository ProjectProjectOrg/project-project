import { Badge } from "@pp/ui/badge"
import { CollapsingLabel } from "@pp/ui/collapsing-label"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { ListFilter, X, type IconType } from "@pp/ui/icons"
import { menuItemMetaClass } from "@pp/ui/menu-styles"
import { TextSwap } from "@pp/ui/text-swap"
import {
  ToolbarButton,
  ToolbarClearButton,
  ToolbarLabel
} from "@pp/ui/toolbar-button"
import {
  Fragment,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode
} from "react"

import { toggled } from "@/features/tickets/lib/ticketFilters"
import { m } from "@/paraglide/messages"

import { ToolbarChevron } from "./shared"

export function FilterMenu({
  count,
  compact = false,
  onClear,
  children
}: Readonly<{
  count: number
  compact?: boolean
  onClear: () => void
  children: ReactNode
}>) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] =
    useState<ComponentProps<typeof DropdownMenuContent>["anchor"]>()
  const active = count > 0
  const [shownCount, setShownCount] = useState(count)
  if (active && count !== shownCount) setShownCount(count)
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        const trigger = triggerRef.current
        if (!open || !trigger) return
        const bounds = trigger.getBoundingClientRect()
        setAnchor({
          getBoundingClientRect: () => bounds,
          contextElement: trigger
        })
      }}
    >
      <div className="group/toolbar relative flex">
        <DropdownMenuTrigger
          ref={triggerRef}
          render={
            <ToolbarButton
              active={active}
              aria-label={
                active
                  ? m.tickets_filters_active_aria_label({
                      count
                    })
                  : m.tickets_filters_aria_label()
              }
            >
              <ListFilter className="size-4" strokeWidth={1.75} />
              <ToolbarLabel show={!compact}>
                {m.tickets_filters_label()}
              </ToolbarLabel>{" "}
              <CollapsingLabel show={active}>
                <Badge variant="count" active>
                  <TextSwap speed="fast">{String(shownCount)}</TextSwap>
                </Badge>
              </CollapsingLabel>
              <CollapsingLabel show={!active}>
                <ToolbarChevron />
              </CollapsingLabel>
              <CollapsingLabel show={active}>
                <span aria-hidden className="block size-5" />
              </CollapsingLabel>
            </ToolbarButton>
          }
        />
        {active && (
          <ToolbarClearButton
            label={m.tickets_filters_clear_all()}
            onClick={onClear}
          />
        )}
      </div>
      <DropdownMenuContent
        anchor={anchor}
        align="start"
        sideOffset={6}
        className="w-52"
        finalFocus={false}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ClearFiltersItem({
  onClear
}: Readonly<{ onClear: () => void }>) {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={onClear} className="cursor-pointer">
        <X className="size-4" strokeWidth={1.75} />
        {m.tickets_filters_clear_all()}
      </DropdownMenuItem>
    </>
  )
}

export function FilterSubmenu({
  icon: Icon,
  label,
  filterable = false,
  className = "w-48",
  children
}: Readonly<{
  icon: IconType
  label: string
  filterable?: boolean
  className?: string
  children: ReactNode
}>) {
  return (
    <DropdownMenuSub filterable={filterable}>
      <DropdownMenuSubTrigger>
        <Icon className="size-4" strokeWidth={1.75} />
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className={className}>
        {children}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

export type CheckOption<A extends string> = Readonly<{
  value: A
  label: string
  content: ReactNode
  separated?: boolean
}>

const NONE_KNOWN: ReadonlyArray<string> = []

export function CheckboxOptions<A extends string>({
  options,
  selected,
  onChange,
  loaded = true,
  known = NONE_KNOWN
}: Readonly<{
  options: ReadonlyArray<CheckOption<A>>
  selected: ReadonlyArray<A> | undefined
  onChange: (next: ReadonlyArray<A> | undefined) => void
  loaded?: boolean
  known?: ReadonlyArray<string>
}>) {
  const checked = new Set(selected)
  const offered = new Set([...options.map((option) => option.value), ...known])
  const stale = loaded
    ? (selected ?? []).filter((value) => !offered.has(value))
    : []
  return (
    <>
      <StaleOptions
        values={stale}
        onRemove={(value) => onChange(toggled(selected, value))}
      />
      {options.map((option) => (
        <Fragment key={option.value}>
          <DropdownMenuCheckboxItem
            label={option.label}
            checked={checked.has(option.value)}
            closeOnClick={false}
            onCheckedChange={() => onChange(toggled(selected, option.value))}
          >
            {option.content}
          </DropdownMenuCheckboxItem>
          {option.separated && <DropdownMenuSeparator />}
        </Fragment>
      ))}
    </>
  )
}

export const filterText = (label: string) => (
  <span className="min-w-0 truncate">{label}</span>
)

export function StaleOptions<A extends string>({
  values,
  onRemove
}: Readonly<{
  values: ReadonlyArray<A>
  onRemove: (value: A) => void
}>) {
  return values.map((value, index) => (
    <Fragment key={value}>
      <DropdownMenuCheckboxItem
        label={value}
        checked
        closeOnClick={false}
        onCheckedChange={() => onRemove(value)}
      >
        <span className="min-w-0 truncate text-muted-foreground line-through">
          {value}
        </span>
        <span data-menu-meta className={menuItemMetaClass}>
          {m.tickets_filters_stale_value()}
        </span>
      </DropdownMenuCheckboxItem>
      {index === values.length - 1 && <DropdownMenuSeparator />}
    </Fragment>
  ))
}
