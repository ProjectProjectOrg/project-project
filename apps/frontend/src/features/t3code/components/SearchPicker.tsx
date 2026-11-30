import { Button } from "@pp/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuEmpty,
  DropdownMenuGroup,
  DropdownMenuInput,
  DropdownMenuLabel,
  DropdownMenuList,
  DropdownMenuRadioGroup,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { ChevronDown } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { menuItemDetailClass } from "@pp/ui/menu-styles"
import { type ReactNode, useState } from "react"

export type SearchPickerItem = Readonly<{
  value: string
  label: string
  detail?: string | undefined
  icon?: ReactNode
}>

export type SearchPickerGroup = Readonly<{
  label?: string
  items: ReadonlyArray<SearchPickerItem>
}>

/**
 * A settings control for choosing one of many: the chosen value in plain
 * text on a field button, and a searchable menu, grouped when the groups
 * carry labels.
 */
export function SearchPicker({
  label,
  value,
  display,
  groups,
  searchPlaceholder,
  noMatch,
  disabled,
  trigger = "field",
  icon,
  onChange
}: Readonly<{
  label: string
  value: string | null
  display: string
  groups: ReadonlyArray<SearchPickerGroup>
  searchPlaceholder: string
  noMatch: string
  disabled?: boolean
  // "chip": a composer field, like the new-ticket tray's.
  trigger?: "field" | "chip"
  icon?: ReactNode
  onChange: (value: string) => void
}>) {
  const [query, setQuery] = useState("")
  return (
    <DropdownMenu
      filterable={{ value: query, onValueChange: setQuery }}
      onOpenChangeComplete={(open) => {
        if (!open) setQuery("")
      }}
    >
      {trigger === "chip" ? (
        <DropdownMenuTrigger
          disabled={disabled}
          render={
            <Button
              type="button"
              variant="ghost"
              tone="strong"
              size="sm"
              aria-label={label}
              className="max-w-56"
            />
          }
        >
          {icon}
          <span className="truncate">{display}</span>
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger
          disabled={disabled}
          render={
            <Button
              type="button"
              variant="field"
              tone="strong"
              size="lg"
              aria-label={label}
              className="max-w-72 min-w-52 justify-between"
            />
          }
        >
          <span className="truncate">{display}</span>
          <ChevronDown
            className="size-4 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        align={trigger === "chip" ? "start" : "end"}
        sideOffset={6}
        className="w-max max-w-[min(24rem,calc(100vw-2rem))] min-w-64"
      >
        <DropdownMenuInput
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
        />
        <DropdownMenuList className="max-h-80">
          {groups.map((group, index) => (
            <DropdownMenuGroup key={group.label ?? index}>
              {group.label === undefined ? null : (
                <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
              )}
              <DropdownMenuRadioGroup
                numbered={groups.length === 1}
                value={
                  group.items.some((item) => item.value === value)
                    ? value
                    : null
                }
                onValueChange={(next) => onChange(next)}
                items={group.items.map((item) => ({
                  value: item.value,
                  textValue: item.label,
                  closeOnClick: true,
                  label: (
                    <>
                      {item.icon}
                      {/* The name keeps its room; the detail gives way. */}
                      <span className="max-w-full shrink-0 truncate">
                        {item.label}
                      </span>
                      {item.detail === undefined ? null : (
                        <span
                          className={cn(
                            menuItemDetailClass,
                            "min-w-0 shrink truncate"
                          )}
                        >
                          {item.detail}
                        </span>
                      )}
                    </>
                  )
                }))}
              />
            </DropdownMenuGroup>
          ))}
        </DropdownMenuList>
        <DropdownMenuEmpty>{noMatch}</DropdownMenuEmpty>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
