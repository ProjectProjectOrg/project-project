import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { Lock, Users, type IconType } from "@pp/ui/icons"
import { PickerFieldValue } from "@pp/ui/picker-field"

import type { SavedView } from "@/features/views/lib/savedViews"
import { m } from "@/paraglide/messages"

type Scope = SavedView["kind"]

const SCOPES = {
  shared: {
    icon: Users,
    label: m.project_views_scope_shared,
    hint: m.project_views_scope_shared_hint
  },
  personal: {
    icon: Lock,
    label: m.project_views_scope_personal,
    hint: m.project_views_scope_personal_hint
  }
} satisfies Record<
  Scope,
  { icon: IconType; label: () => string; hint: () => string }
>

export function ViewScopeSelect({
  value,
  scopes,
  onChange
}: Readonly<{
  value: Scope
  // A single scope shows the chip without a menu.
  scopes: ReadonlyArray<Scope>
  onChange: (scope: Scope) => void
}>) {
  const shown = SCOPES[value]
  const Icon = shown.icon
  return (
    <DropdownMenu disabled={scopes.length < 2}>
      <DropdownMenuTrigger
        render={
          <PickerFieldValue
            size="sm"
            label={shown.label()}
            icon={<Icon className="size-3.5" strokeWidth={1.75} />}
            iconKey={value}
            aria-label={m.project_views_scope_select_aria({
              label: shown.label()
            })}
          />
        }
      />
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuRadioGroup
          items={scopes.map((scope) => {
            const option = SCOPES[scope]
            const OptionIcon = option.icon
            return {
              value: scope,
              textValue: option.label(),
              closeOnClick: true,
              className: "items-start",
              label: (
                <span className="flex min-w-0 items-start gap-2">
                  <span className="flex h-lh shrink-0 items-center">
                    <OptionIcon className="size-4" strokeWidth={1.75} />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span>{option.label()}</span>
                    <span className="text-caption text-muted-foreground">
                      {option.hint()}
                    </span>
                  </span>
                </span>
              )
            }
          })}
          value={value}
          onValueChange={onChange}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
