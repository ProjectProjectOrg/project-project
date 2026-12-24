import { Badge, type BadgeTone } from "@pp/ui/badge"
import { Button } from "@pp/ui/button"
import { DropdownMenuTrigger } from "@pp/ui/dropdown-menu"
import type { IconType } from "@pp/ui/icons"
import { MoreHorizontal, Plus } from "@pp/ui/icons"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput
} from "@pp/ui/input-group"
import { cn } from "@pp/ui/lib/utils"
import { Select, SelectTrigger } from "@pp/ui/select"
import { TextSwap } from "@pp/ui/text-swap"
import type { FormEvent, ReactNode } from "react"

import { m } from "@/paraglide/messages"

export type RoleMeta = Readonly<{
  label: () => string
  icon: IconType
  tone: BadgeTone
}>

export function RoleBadge({ meta }: Readonly<{ meta: RoleMeta }>) {
  const Icon = meta.icon
  return (
    <Badge tone={meta.tone} size="sm">
      <Icon strokeWidth={1.75} />
      {meta.label()}
    </Badge>
  )
}

export function RoleSelect<R extends string>({
  value,
  onChange,
  roles,
  meta
}: Readonly<{
  value: R
  onChange: (role: R) => void
  roles: ReadonlyArray<R>
  meta: Readonly<Record<R, RoleMeta>>
}>) {
  const current = meta[value]
  const Icon = current.icon
  return (
    <Select
      items={roles.map((role) => {
        const RoleIcon = meta[role].icon
        return {
          value: role,
          textValue: meta[role].label(),
          label: (
            <>
              <RoleIcon className="size-4" strokeWidth={1.75} />
              {meta[role].label()}
            </>
          )
        }
      })}
      value={value}
      onValueChange={onChange}
      contentProps={{ align: "end", className: "w-32" }}
    >
      <SelectTrigger
        render={
          <Badge
            tone={current.tone}
            size="sm"
            className="cursor-pointer"
            render={
              <button
                type="button"
                data-slot="input-group-control"
                aria-label={m.members_role_select_aria_label({
                  role: current.label()
                })}
              />
            }
          >
            <TextSwap
              className="gap-1"
              icon={<Icon className="size-3 shrink-0" strokeWidth={1.75} />}
            >
              {current.label()}
            </TextSwap>
          </Badge>
        }
      />
    </Select>
  )
}

export function AddMemberForm({
  email,
  onEmailChange,
  placeholder,
  submitting,
  submitted,
  error,
  roleSelect,
  onSubmit,
  onFocusChange
}: Readonly<{
  email: string
  onEmailChange: (email: string) => void
  placeholder: string
  submitting: boolean
  submitted: boolean
  error: ReactNode
  roleSelect: ReactNode
  onSubmit: (e: FormEvent<HTMLFormElement>) => void
  onFocusChange?: (focused: boolean) => void
}>) {
  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-wrap items-center justify-end gap-2"
    >
      <InputGroup className="min-w-0 flex-1 max-[480px]:basis-full">
        <InputGroupAddon>
          <Plus className="size-4" strokeWidth={1.75} />
        </InputGroupAddon>
        <InputGroupInput
          type="email"
          value={email}
          onChange={(e) => onEmailChange(e.target.value)}
          onFocus={() => onFocusChange?.(true)}
          onBlur={() => onFocusChange?.(false)}
          placeholder={placeholder}
          aria-label={m.members_add_email_aria_label()}
          disabled={submitting}
        />
        {roleSelect}
        {error ? (
          <span className="shrink-0 text-caption text-destructive">
            {error}
          </span>
        ) : null}
        {!error && submitted ? (
          <span
            className="shrink-0 text-caption text-muted-foreground"
            role="status"
          >
            {m.members_add_success()}
          </span>
        ) : null}
      </InputGroup>
      <Button
        type="submit"
        variant="tertiary"
        size="lg"
        disabled={submitting || !email.trim()}
        loading={submitting}
      >
        {m.members_add_button()}
      </Button>
    </form>
  )
}

export function EmailText({ address }: Readonly<{ address: string }>) {
  const at = address.lastIndexOf("@")
  return (
    <span className="max-sm:inline-block">
      {address.slice(0, at)}
      <wbr />
      {address.slice(at)}
    </span>
  )
}

export function MemberRowLayout({
  leading,
  title,
  titleMuted = false,
  isSelf = false,
  subtitle,
  error,
  pulsing = false,
  children
}: Readonly<{
  leading: ReactNode
  title: ReactNode
  titleMuted?: boolean
  isSelf?: boolean
  subtitle: ReactNode
  error?: ReactNode
  pulsing?: boolean
  children: ReactNode
}>) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 py-2.5 pr-3 pl-3",
        pulsing && "animate-pulse"
      )}
    >
      {leading}
      <div className="min-w-0 flex-1 leading-tight">
        <div
          className={cn(
            "text-body font-semibold max-sm:line-clamp-2 max-sm:wrap-anywhere sm:truncate",
            titleMuted && "text-muted-foreground"
          )}
        >
          {title}
          {isSelf && (
            <span className="ml-2 text-micro text-muted-foreground">
              {m.members_self_indicator()}
            </span>
          )}
        </div>
        <div className="text-caption text-muted-foreground max-sm:wrap-anywhere sm:truncate">
          {subtitle}
        </div>
        {error ? (
          <div className="text-caption text-destructive" role="alert">
            {error}
          </div>
        ) : null}
      </div>
      {children}
    </div>
  )
}

export function PendingInviteRow({
  email,
  role,
  pulsing,
  menu
}: Readonly<{
  email: string
  role: RoleMeta
  pulsing?: boolean
  menu: ReactNode
}>) {
  const initial = email.trim().charAt(0).toUpperCase() || "?"
  return (
    <MemberRowLayout
      leading={
        <div className="grid size-8 shrink-0 place-items-center rounded-full border border-dashed border-border text-caption text-muted-foreground tabular-nums">
          {initial}
        </div>
      }
      title={<EmailText address={email} />}
      titleMuted
      subtitle={m.members_pending_detail()}
      pulsing={pulsing}
    >
      <Badge tone="muted" size="sm" className="max-sm:hidden">
        {m.members_pending_badge()}
      </Badge>
      <RoleBadge meta={role} />
      {menu}
    </MemberRowLayout>
  )
}

export function MemberMenuSpacer() {
  return <span className="size-8 shrink-0" />
}

export function MemberMenuTrigger({ label }: Readonly<{ label: string }>) {
  return (
    <DropdownMenuTrigger
      render={
        <Button variant="ghost" size="square-8" aria-label={label}>
          <MoreHorizontal className="size-4" strokeWidth={1.75} />
        </Button>
      }
    />
  )
}
