import { useAtomSet } from "@effect/atom-react"
import type { InstanceUserDetail } from "@pp/shared"
import { ConfirmButton } from "@pp/ui/confirm-button"
import * as Cause from "effect/Cause"
import * as Predicate from "effect/Predicate"

import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

import {
  instanceUserRequest,
  setInstanceUserDisabled,
  signOutInstanceUser
} from "../atoms/instanceUsers"

export function SignOutEverywhere({
  user
}: Readonly<{ user: InstanceUserDetail }>) {
  const signOut = useAtomSet(
    signOutInstanceUser(instanceUserRequest(user.id)),
    {
      mode: "promiseExit"
    }
  )
  return (
    <ConfirmButton.Root>
      <ConfirmButton.Trigger variant="tertiary" size="sm">
        {m.instance_sign_out()}
      </ConfirmButton.Trigger>
      <ConfirmButton.Confirm>
        <ConfirmButton.Action
          cancelLabel={m.common_cancel_button()}
          describeError={describeCause}
          prompt={m.instance_sign_out_confirm()}
          label={m.instance_sign_out()}
          onConfirm={() => signOut()}
        />
      </ConfirmButton.Confirm>
    </ConfirmButton.Root>
  )
}

const describeDisableError = (cause: Cause.Cause<unknown>) =>
  Predicate.isTagged(Cause.squash(cause), "Forbidden")
    ? m.instance_disable_admin()
    : describeCause(cause)

export function ToggleDisabled({
  user
}: Readonly<{ user: InstanceUserDetail }>) {
  const setDisabled = useAtomSet(
    setInstanceUserDisabled(instanceUserRequest(user.id)),
    { mode: "promiseExit" }
  )
  const label = user.disabled ? m.instance_enable() : m.instance_disable()
  return (
    <ConfirmButton.Root>
      <ConfirmButton.Trigger variant="tertiary" size="sm">
        {label}
      </ConfirmButton.Trigger>
      <ConfirmButton.Confirm>
        <ConfirmButton.Action
          cancelLabel={m.common_cancel_button()}
          describeError={describeDisableError}
          prompt={
            user.disabled
              ? m.instance_enable_confirm()
              : m.instance_disable_confirm()
          }
          label={label}
          tone={user.disabled ? "neutral" : "destructive"}
          onConfirm={() => setDisabled({ disabled: !user.disabled })}
        />
      </ConfirmButton.Confirm>
    </ConfirmButton.Root>
  )
}
