import { mergeProps } from "@base-ui/react/merge-props"
import { Select as SelectPrimitive } from "@base-ui/react/select"
import {
  createContext,
  use,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode
} from "react"

import type { IconComponent } from "../lib/icon"
import { openOnReleaseProps } from "../lib/openOnRelease"
import {
  PopupAnchorProvider,
  usePopupAnchor,
  useTriggerAnchorRef
} from "../lib/popupAnchor"
import { cn } from "../lib/utils"
import { Button } from "./button"
import { ChevronDown } from "./icons"
import { MenuHighlight } from "./menu-highlight"
import {
  PopupLayerContext,
  menuItemClass,
  menuPopupClass,
  menuSeparatorClass,
  useRaisedPopupClass
} from "./menu-styles"
import { TextSwap } from "./text-swap"

export type SelectOption<Value extends string> = Readonly<{
  value: Value
  label: ReactNode
  textValue?: string
  // A line under the label in the menu (what the choice does); the trigger
  // shows the label alone.
  description?: string
  icon?: IconComponent
  separated?: boolean
  disabled?: boolean
}>

type SelectBaseProps<Value extends string> = Readonly<{
  items: ReadonlyArray<SelectOption<Value> | SelectOption<string>>
  children: ReactNode
  contentProps?: Omit<SelectContentProps, "children">
  disabled?: boolean
  name?: string
  required?: boolean
  open?: boolean
  onOpenChange?: (
    open: boolean,
    details: SelectPrimitive.Root.OpenChangeEventDetails
  ) => void
  size?: "default" | "compact"
}>

type SingleSelectProps<Value extends string> = SelectBaseProps<Value> &
  Readonly<{
    multiple?: false
    value?: NoInfer<Value> | null
    defaultValue?: NoInfer<Value> | null
    onValueChange?: (value: NoInfer<Value>) => void
  }>

type MultipleSelectProps<Value extends string> = SelectBaseProps<Value> &
  Readonly<{
    multiple: true
    value?: ReadonlyArray<NoInfer<Value>>
    defaultValue?: ReadonlyArray<NoInfer<Value>>
    onValueChange?: (value: ReadonlyArray<NoInfer<Value>>) => void
  }>

export type SelectProps<Value extends string = string> =
  | SingleSelectProps<Value>
  | MultipleSelectProps<Value>

// The chosen value, or several with `multiple`, or null while none is.
type Chosen = string | ReadonlyArray<string> | null

// The options, for the trigger: it shows the chosen option's label itself so
// it can roll it through TextSwap.
type SelectShared = Readonly<{
  items: ReadonlyArray<SelectOption<string>>
  value: Chosen
}>

const SelectItemsContext = createContext<SelectShared>({
  items: [],
  value: null
})

function Select<const Items extends ReadonlyArray<SelectOption<string>>>(
  props: SelectProps<Items[number]["value"]> & Readonly<{ items: Items }>
) {
  const {
    items,
    children,
    contentProps,
    disabled,
    name,
    required,
    open,
    onOpenChange,
    size = "default"
  } = props
  // Mirror the value (controlled or not) so the trigger can swap its label
  // itself instead of going through Select.Value.
  const [uncontrolled, setUncontrolled] = useState<Chosen>(
    props.defaultValue ?? null
  )
  const chosen: Chosen =
    props.value === undefined ? uncontrolled : (props.value ?? null)
  const shared = {
    items,
    disabled,
    name,
    required,
    open,
    onOpenChange: onOpenChange
      ? (next: boolean, details: SelectPrimitive.Root.OpenChangeEventDetails) =>
          onOpenChange(next, details)
      : undefined,
    modal: false
  }
  const content = (
    <SelectContent
      {...(size === "compact" ? compactContentProps : undefined)}
      {...contentProps}
    >
      {items.map((item) => (
        <SelectItem
          key={item.value}
          value={item.value}
          label={item.textValue}
          icon={item.icon}
          description={item.description}
          separated={item.separated}
          disabled={item.disabled}
        >
          {item.label}
        </SelectItem>
      ))}
    </SelectContent>
  )

  if (props.multiple) {
    return (
      <SelectPrimitive.Root<Items[number]["value"], true>
        {...shared}
        multiple
        value={props.value}
        defaultValue={props.defaultValue}
        onValueChange={(next) => {
          setUncontrolled(next)
          props.onValueChange?.(next)
        }}
      >
        <PopupAnchorProvider>
          <SelectItemsContext value={{ items, value: chosen }}>
            {children}
          </SelectItemsContext>
          {content}
        </PopupAnchorProvider>
      </SelectPrimitive.Root>
    )
  }

  return (
    <SelectPrimitive.Root<Items[number]["value"]>
      {...shared}
      value={props.value}
      defaultValue={props.defaultValue}
      onValueChange={(next) => {
        if (next === null) return
        setUncontrolled(next)
        props.onValueChange?.(next)
      }}
    >
      <PopupAnchorProvider>
        <SelectItemsContext value={{ items, value: chosen }}>
          {children}
        </SelectItemsContext>
        {content}
      </PopupAnchorProvider>
    </SelectPrimitive.Root>
  )
}

const compactContentProps = {
  sideOffset: 4
} as const

type SelectTriggerProps = Omit<
  ComponentProps<typeof SelectPrimitive.Trigger>,
  "children" | "render"
> &
  Readonly<{
    // bordered: the field look, like Input. borderless: a ghost button.
    variant?: "bordered" | "borderless"
    size?: "default" | "compact"
    icon?: IconComponent
    placeholder?: string
    selectedLabel?: ReactNode
    error?: string
    render?: ReactElement
    children?: ReactNode
  }>

// A text label rolls through TextSwap; a label with elements (an option that
// brings its own icon) shows as is.
function ChosenLabel({
  label,
  className
}: Readonly<{ label: ReactNode; className?: string }>) {
  if (typeof label === "string")
    return <TextSwap className={className}>{label}</TextSwap>
  return (
    <span className={cn("flex min-w-0 items-center truncate", className)}>
      {label}
    </span>
  )
}

const labelFor = (
  items: ReadonlyArray<SelectOption<string>>,
  value: string | ReadonlyArray<string>
) => {
  if (typeof value === "string")
    return items.find((option) => option.value === value)?.label ?? value
  return value
    .map(
      (one) => items.find((option) => option.value === one)?.textValue ?? one
    )
    .join(", ")
}

// The trigger is a Button underneath (variant "field"), so it shares the
// button's height, corners, focus ring, press and disabled cursor.
function SelectTrigger({
  className,
  variant = "bordered",
  size = "default",
  icon: Icon,
  placeholder,
  selectedLabel,
  error,
  render,
  children,
  ref,
  ...props
}: SelectTriggerProps) {
  const { items, value: chosen } = use(SelectItemsContext)
  const anchorRef = useTriggerAnchorRef(ref)
  if (render) {
    return (
      <SelectPrimitive.Trigger
        ref={anchorRef}
        render={render}
        className={className}
        {...mergeProps(openOnReleaseProps, props)}
      >
        {children}
      </SelectPrimitive.Trigger>
    )
  }

  return (
    <div className="flex max-w-full min-w-0 flex-col gap-1">
      <SelectPrimitive.Trigger
        ref={anchorRef}
        aria-invalid={error ? true : undefined}
        render={
          <Button
            type="button"
            variant={variant === "borderless" ? "ghost" : "field"}
            tone="strong"
            size={size === "compact" ? "sm" : "lg"}
          />
        }
        className={cn(
          "gap-2",
          size === "compact" ? "min-w-0" : "min-w-[160px]",
          className
        )}
        {...mergeProps(openOnReleaseProps, props)}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {Icon ? (
            <Icon
              size={16}
              strokeWidth={1.5}
              className="shrink-0 text-muted-foreground transition-[color,stroke-width] duration-80 group-hover:stroke-[2] group-hover:text-foreground"
            />
          ) : null}
          {children ?? (
            <ChosenLabel
              label={
                chosen === null
                  ? placeholder
                  : (selectedLabel ?? labelFor(items, chosen))
              }
              className={cn(
                "flex-1 gap-2 text-left",
                chosen === null && "text-muted-foreground"
              )}
            />
          )}
        </span>
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-[rotate,color] duration-280 ease-spring group-hover:text-foreground group-data-[popup-open]:rotate-180 group-data-[popup-open]:text-foreground motion-reduce:transition-none"
          strokeWidth={2}
        />
      </SelectPrimitive.Trigger>
      {error ? (
        <span className="pl-3 text-caption text-destructive">{error}</span>
      ) : null}
    </div>
  )
}

const SelectValue = SelectPrimitive.Value

type SelectContentProps = Readonly<{
  className?: string
  children: ReactNode
  align?: "start" | "center" | "end"
  side?: "top" | "bottom" | "left" | "right"
  sideOffset?: number
  finalFocus?: ComponentProps<typeof SelectPrimitive.Popup>["finalFocus"]
}>

function SelectContent({
  className,
  children,
  align = "start",
  side = "bottom",
  sideOffset = 6,
  finalFocus
}: SelectContentProps) {
  const anchor = usePopupAnchor(undefined)
  const raisedClass = useRaisedPopupClass()
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        align={align}
        side={side}
        sideOffset={sideOffset}
        alignItemWithTrigger={false}
        anchor={anchor}
        className="outline-none"
      >
        <SelectPrimitive.Popup
          finalFocus={finalFocus}
          onClick={(event) => event.stopPropagation()}
          className={cn(
            menuPopupClass,
            raisedClass,
            // At least 192px so a compact trigger still gets a list wide
            // enough to read, and at least as wide as a wider trigger.
            "min-w-[max(12rem,var(--anchor-width))]",
            className
          )}
        >
          <MenuHighlight />
          <PopupLayerContext value={true}>{children}</PopupLayerContext>
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  )
}

type SelectItemProps = Omit<
  ComponentProps<typeof SelectPrimitive.Item>,
  "value" | "label"
> &
  Readonly<{
    value: string
    label?: string
    description?: string
    icon?: IconComponent
    separated?: boolean
  }>

// The chosen row marks itself like a DropdownMenu radio row: a dot pops into
// its leading slot, which every row keeps so labels never shift, and the label
// turns semibold. No row fill and
// no trailing tick, so it never stacks with the sliding highlight.
const choiceItemClass =
  "transition-[color,font-weight] duration-150 data-[selected]:font-semibold data-[selected]:text-foreground lit:duration-0 motion-reduce:transition-none"

const choiceIndicatorClass =
  "w-4 shrink-0 opacity-0 transition-opacity duration-80 ease-standard group-data-[selected]/choice:opacity-100 group-data-[selected]/choice:duration-60 motion-reduce:transition-none"

const choiceDotClass =
  "origin-center fill-current [scale:0] transition-[scale] duration-80 ease-standard group-data-[selected]/choice:[scale:1] group-data-[selected]/choice:duration-260 group-data-[selected]/choice:delay-60 group-data-[selected]/choice:ease-spring motion-reduce:transition-none"

function SelectItem({
  className,
  children,
  value,
  label,
  description,
  icon: Icon,
  separated = false,
  ...props
}: SelectItemProps) {
  const text = (
    <SelectPrimitive.ItemText className="flex min-w-0 flex-1 items-center gap-2 truncate">
      {children}
    </SelectPrimitive.ItemText>
  )
  const item = (
    <SelectPrimitive.Item
      value={value}
      label={label ?? (typeof children === "string" ? children : undefined)}
      className={cn(
        menuItemClass,
        "group/choice",
        choiceItemClass,
        // With a description the row grows to two lines; the dot and icon
        // stay level with the label.
        description !== undefined &&
          "items-start [&>[aria-hidden]]:mt-0.5 [&>svg]:mt-0.5",
        className
      )}
      {...props}
    >
      <SelectPrimitive.ItemIndicator
        keepMounted
        aria-hidden
        className={choiceIndicatorClass}
      >
        <svg viewBox="0 0 16 16" className="size-4 overflow-visible">
          <circle cx="8" cy="8" r="3" className={choiceDotClass} />
        </svg>
      </SelectPrimitive.ItemIndicator>
      {Icon ? <Icon size={16} strokeWidth={1.5} /> : null}
      {description === undefined ? (
        text
      ) : (
        <span className="flex max-w-64 min-w-0 flex-1 flex-col gap-0.5">
          {text}
          <span className="text-caption font-normal text-muted-foreground">
            {description}
          </span>
        </span>
      )}
    </SelectPrimitive.Item>
  )
  if (!separated) return item
  return (
    <>
      {item}
      <SelectSeparator />
    </>
  )
}

function SelectSeparator({
  className,
  ...props
}: ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      className={cn(menuSeparatorClass, className)}
      {...props}
    />
  )
}

export { Select, SelectTrigger, SelectValue }

export type { SelectContentProps, SelectTriggerProps }
