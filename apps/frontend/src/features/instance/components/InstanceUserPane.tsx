import { useAtomRefresh, useAtomValue } from "@effect/atom-react"
import type { InstanceUserDetail, UserId } from "@pp/shared"
import { Badge } from "@pp/ui/badge"
import { Button } from "@pp/ui/button"
import { cn } from "@pp/ui/lib/utils"
import { MemberAvatar } from "@pp/ui/member-avatar"
import { useState, type ReactNode } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { SettingsSkeleton } from "@/components/shell/settings/SettingsSkeleton"
import { RoleBadge } from "@/features/members/components/MemberList"
import { ORG_ROLE_META } from "@/features/members/lib/orgRoles"
import { perLocale } from "@/lib/perLocale"
import { formatRelative, useNow } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"

import { instanceUser, instanceUserRequest } from "../atoms/instanceUsers"
import { ChangeEmailForm } from "../forms/change-email"
import { SignOutEverywhere, ToggleDisabled } from "./AccountAccess"
import { RemoveSignIn } from "./RemoveSignIn"
import { SignInMark, signInMethods } from "./SignInMethod"

const longDate = perLocale(Intl.DateTimeFormat, { dateStyle: "long" })

export function InstanceUserPane({ userId }: Readonly<{ userId: UserId }>) {
  const atom = instanceUser(instanceUserRequest(userId))
  const result = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)
  return (
    <AsyncView
      result={result}
      reset={refresh}
      contained
      onInitial={() => <SettingsSkeleton rows={4} />}
      onSuccess={({ value, waiting }) => (
        <UserDetail user={value} waiting={waiting} />
      )}
    />
  )
}

function UserDetail({
  user,
  waiting
}: Readonly<{ user: InstanceUserDetail; waiting: boolean }>) {
  const now = useNow()
  const [editingEmail, setEditingEmail] = useState(false)
  return (
    <article className="flex flex-col gap-8 px-4 pt-1">
      <header className="flex flex-col gap-4">
        <div className="flex items-center gap-4">
          <MemberAvatar member={user} size={48} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h2 className="flex items-center gap-2 text-title font-semibold">
              <span className="truncate">{user.name || user.email}</span>
              {user.disabled ? (
                <span className={cn(waiting && "animate-pulse")}>
                  <Badge tone="red" size="xs">
                    {m.instance_user_disabled()}
                  </Badge>
                </span>
              ) : null}
            </h2>
            <p
              className={cn(
                "truncate text-body text-muted-foreground",
                waiting && "animate-pulse"
              )}
            >
              {user.email}
            </p>
          </div>
          {editingEmail ? null : (
            <Button
              variant="tertiary"
              size="sm"
              onClick={() => setEditingEmail(true)}
            >
              {m.instance_email_change()}
            </Button>
          )}
        </div>
        {editingEmail ? (
          <ChangeEmailForm user={user} onClose={() => setEditingEmail(false)} />
        ) : null}
      </header>
      <dl className="grid grid-cols-3 gap-4">
        <Fact label={m.instance_user_last_active()}>
          {user.lastActiveAt === null
            ? m.instance_users_never_active()
            : formatRelative(user.lastActiveAt, now)}
        </Fact>
        <Fact label={m.instance_user_active_sessions()}>
          <span className={cn(waiting && "animate-pulse")}>
            {user.activeSessions}
          </span>
        </Fact>
        <Fact label={m.instance_user_joined()}>
          {longDate(getLocale()).format(user.createdAt)}
        </Fact>
      </dl>
      <Section
        heading={m.instance_user_orgs_heading()}
        count={user.orgs.length}
      >
        {user.orgs.length === 0 ? (
          <p className="py-2 text-body text-muted-foreground">
            {m.instance_user_no_orgs()}
          </p>
        ) : (
          user.orgs.map((org) => (
            <Row key={org.slug} label={org.name}>
              <RoleBadge meta={ORG_ROLE_META[org.role]} />
            </Row>
          ))
        )}
      </Section>
      <Section heading={m.instance_user_sign_in_heading()}>
        {signInMethods(user.signInMethods).map((method) => (
          <Row
            key={method.id}
            label={
              <span className="flex items-center gap-2.5">
                <SignInMark id={method.id} />
                {method.label}
              </span>
            }
          >
            {method.id === "email" ? null : (
              <RemoveSignIn
                user={user}
                providerId={method.id}
                label={method.label}
              />
            )}
          </Row>
        ))}
      </Section>
      <Section heading={m.instance_access_heading()}>
        <Row
          label={
            <Described
              label={m.instance_sign_out_everywhere()}
              hint={m.instance_sign_out_everywhere_hint()}
            />
          }
        >
          <SignOutEverywhere user={user} />
        </Row>
        <Row
          pending={waiting}
          label={
            user.disabled ? (
              <Described
                label={m.instance_enable_label()}
                hint={m.instance_enable_hint()}
              />
            ) : (
              <Described
                label={m.instance_disable_label()}
                hint={m.instance_disable_hint()}
              />
            )
          }
        >
          <ToggleDisabled user={user} />
        </Row>
      </Section>
    </article>
  )
}

function Fact({
  label,
  children
}: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="truncate text-body tabular-nums">{children}</dd>
    </div>
  )
}

function Described({ label, hint }: Readonly<{ label: string; hint: string }>) {
  return (
    <span className="flex flex-col gap-0.5 py-2">
      {label}
      <span className="text-caption whitespace-normal text-muted-foreground">
        {hint}
      </span>
    </span>
  )
}

function Section({
  heading,
  count,
  children
}: Readonly<{ heading: string; count?: number; children: ReactNode }>) {
  return (
    <section className="flex flex-col">
      <h3 className="flex items-baseline gap-2 pb-1 text-body font-semibold">
        {heading}
        {count === undefined || count === 0 ? null : (
          <span className="text-caption font-normal text-muted-foreground tabular-nums">
            {count}
          </span>
        )}
      </h3>
      {children}
    </section>
  )
}

function Row({
  label,
  pending = false,
  children
}: Readonly<{ label: ReactNode; pending?: boolean; children?: ReactNode }>) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-3 border-b border-border last:border-b-0">
      <span
        className={cn("min-w-0 truncate text-body", pending && "animate-pulse")}
      >
        {label}
      </span>
      {children}
    </div>
  )
}
