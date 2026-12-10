import { cliOAuthClient } from "@pp/shared"
import { Button } from "@pp/ui/button"
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
  REGEXP_ONLY_DIGITS_AND_CHARS
} from "@pp/ui/input-otp"

import { useAppForm } from "@/lib/form"
import { m } from "@/paraglide/messages"

import { deviceCodeFormOpts } from "./opts"

// Two groups of four, as `pp login --device` prints the code.
const half = cliOAuthClient.deviceCodeLength / 2
const firstSlots = Array.from({ length: half }, (_, index) => index)
const secondSlots = firstSlots.map((index) => index + half)

export function DeviceCodeForm({
  onSubmit
}: Readonly<{ onSubmit: (userCode: string) => void }>) {
  const form = useAppForm({
    ...deviceCodeFormOpts,
    onSubmit: ({ value }) => onSubmit(value.userCode)
  })

  return (
    <form
      noValidate
      className="flex w-full flex-col items-center gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.Field name="userCode">
        {(field) => {
          const invalid = field.errors.length > 0
          return (
            <>
              {/* The error takes the description's place, so nothing moves. */}
              <p
                role={invalid ? "alert" : undefined}
                className={
                  invalid
                    ? "text-center text-body text-destructive"
                    : "text-center text-body text-muted-foreground"
                }
              >
                {invalid
                  ? m.auth_device_code_required()
                  : m.auth_device_enter_body()}
              </p>
              <InputOTP
                maxLength={cliOAuthClient.deviceCodeLength}
                value={field.value}
                onChange={(value) => field.handleChange(value.toUpperCase())}
                onBlur={field.handleBlur}
                pattern={REGEXP_ONLY_DIGITS_AND_CHARS}
                pasteTransformer={(pasted) =>
                  pasted.replace(/[^a-z0-9]/giu, "")
                }
                aria-label={m.auth_device_code_aria_label()}
                aria-invalid={invalid}
              >
                <InputOTPGroup>
                  {firstSlots.map((index) => (
                    <InputOTPSlot key={index} index={index} />
                  ))}
                </InputOTPGroup>
                <InputOTPSeparator />
                <InputOTPGroup>
                  {secondSlots.map((index) => (
                    <InputOTPSlot key={index} index={index} />
                  ))}
                </InputOTPGroup>
              </InputOTP>
            </>
          )
        }}
      </form.Field>
      <Button type="submit" size="lg" className="w-full">
        {m.auth_device_continue_button()}
      </Button>
    </form>
  )
}
