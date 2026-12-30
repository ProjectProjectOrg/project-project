import { useAtomSet, useAtomValue } from "@effect/atom-react"
import type { InstanceUserDetail } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Input } from "@pp/ui/input"
import * as Exit from "effect/Exit"
import * as Predicate from "effect/Predicate"

import { errorMessage } from "@/lib/errorMessage"
import { useAppForm } from "@/lib/form"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

import {
  changeInstanceUserEmail,
  instanceUserRequest
} from "../../atoms/instanceUsers"
import { changeEmailFormOpts } from "./opts"

export function ChangeEmailForm({
  user,
  onClose
}: Readonly<{ user: InstanceUserDetail; onClose: () => void }>) {
  const atom = changeInstanceUserEmail(instanceUserRequest(user.id))
  const change = useAtomSet(atom, { mode: "promiseExit" })
  const state = useAtomValue(atom)
  const failure = state.waiting
    ? null
    : mutationErrorText(state, (error) =>
        Predicate.isTagged(error, "EmailTaken")
          ? m.instance_email_taken({ name: error.takenBy })
          : Predicate.isTagged(error, "Forbidden")
            ? m.instance_email_admin()
            : errorMessage(error)
      )
  const form = useAppForm({
    ...changeEmailFormOpts(user.email),
    onSubmit: async ({ value }) => {
      const exit = await change({ email: value.email })
      if (Exit.isSuccess(exit)) onClose()
    }
  })
  return (
    <form
      noValidate
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (!state.waiting) void form.handleSubmit()
      }}
    >
      <form.Field name="email">
        {(field) => (
          <>
            <Input
              type="email"
              value={field.value}
              onChange={(event) => field.handleChange(event.target.value)}
              onBlur={field.handleBlur}
              onKeyDown={(event) => {
                if (event.key === "Escape") onClose()
              }}
              aria-label={m.instance_email_label()}
              aria-invalid={field.errors.length > 0}
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- focus follows the click on Change email that opened the form
              autoFocus
            />
            {field.errors.length > 0 ? (
              <p role="alert" className="text-caption text-destructive">
                {m.instance_email_invalid()}
              </p>
            ) : null}
          </>
        )}
      </form.Field>
      {failure === null ? (
        <p className="text-caption text-muted-foreground">
          {m.instance_email_hint()}
        </p>
      ) : (
        <p role="alert" className="text-caption text-destructive">
          {failure}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {m.common_cancel_button()}
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          loading={state.waiting}
        >
          {m.instance_email_save()}
        </Button>
      </div>
    </form>
  )
}
