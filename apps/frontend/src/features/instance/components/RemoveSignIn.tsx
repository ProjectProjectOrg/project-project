import { useAtomSet } from "@effect/atom-react"
import type { InstanceUserDetail } from "@pp/shared"
import { ConfirmButton } from "@pp/ui/confirm-button"

import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

import {
  instanceUserRequest,
  removeInstanceUserSignIn
} from "../atoms/instanceUsers"

export function RemoveSignIn({
  user,
  providerId,
  label
}: Readonly<{ user: InstanceUserDetail; providerId: string; label: string }>) {
  const remove = useAtomSet(
    removeInstanceUserSignIn({ req: instanceUserRequest(user.id), providerId }),
    { mode: "promiseExit" }
  )
  const last = user.signInMethods.length === 1
  return (
    <ConfirmButton.Root>
      <ConfirmButton.Trigger variant="tertiary" size="sm">
        {m.instance_sign_in_remove()}
      </ConfirmButton.Trigger>
      <ConfirmButton.Confirm>
        <ConfirmButton.Action
          cancelLabel={m.common_cancel_button()}
          describeError={describeCause}
          prompt={
            last
              ? m.instance_sign_in_remove_last()
              : m.instance_sign_in_remove_confirm({ provider: label })
          }
          label={m.instance_sign_in_remove()}
          onConfirm={() => remove()}
        />
      </ConfirmButton.Confirm>
    </ConfirmButton.Root>
  )
}
