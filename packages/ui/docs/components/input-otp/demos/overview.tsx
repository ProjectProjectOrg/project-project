import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
  REGEXP_ONLY_DIGITS_AND_CHARS
} from "@pp/ui/input-otp"
import { OTPInputContext } from "input-otp"
import { LayoutGroup } from "motion/react"
import { useId, useState, type ReactNode } from "react"

function Cell({
  caption,
  children
}: Readonly<{ caption: string; children: ReactNode }>) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-3">
      <div className="flex h-12 items-center">{children}</div>
      <span className="text-caption text-muted-foreground">{caption}</span>
    </div>
  )
}

function Four({
  label,
  value,
  disabled,
  invalid
}: Readonly<{
  label: string
  value?: string
  disabled?: boolean
  invalid?: boolean
}>) {
  return (
    <InputOTP
      maxLength={4}
      aria-label={label}
      defaultValue={value}
      disabled={disabled}
      aria-invalid={invalid}
    >
      <InputOTPGroup>
        {[0, 1, 2, 3].map((index) => (
          <InputOTPSlot key={index} index={index} />
        ))}
      </InputOTPGroup>
    </InputOTP>
  )
}

// Hover and focus can't be pinned on the hidden input, so these cells draw
// the slots from a fixed state, the way InputOTP would while hovered or
// typing.
function Pinned({
  value,
  active,
  force
}: Readonly<{ value: string; active?: number; force?: string }>) {
  const slots = [0, 1, 2, 3].map((index) => ({
    char: value[index] ?? null,
    placeholderChar: null,
    isActive: index === active,
    hasFakeCaret: index === active && value[index] === undefined
  }))
  return (
    <LayoutGroup id={useId()}>
      <div data-force={force} className="group/otp flex items-center gap-2">
        <OTPInputContext
          value={{ slots, isFocused: active !== undefined, isHovering: false }}
        >
          <InputOTPGroup>
            {[0, 1, 2, 3].map((index) => (
              <InputOTPSlot key={index} index={index} />
            ))}
          </InputOTPGroup>
        </OTPInputContext>
      </div>
    </LayoutGroup>
  )
}

// At its real size: under CSS zoom, motion measures the ring's glide in the
// wrong scale and it starts half a slot back.
function Large() {
  const [value, setValue] = useState("")
  return (
    <div className="flex justify-center py-4">
      <InputOTP
        maxLength={8}
        value={value}
        onChange={(next) => setValue(next.toUpperCase())}
        pattern={REGEXP_ONLY_DIGITS_AND_CHARS}
        aria-label="Code from your terminal"
      >
        <InputOTPGroup>
          {[0, 1, 2, 3].map((index) => (
            <InputOTPSlot key={index} index={index} />
          ))}
        </InputOTPGroup>
        <InputOTPSeparator />
        <InputOTPGroup>
          {[4, 5, 6, 7].map((index) => (
            <InputOTPSlot key={index} index={index} />
          ))}
        </InputOTPGroup>
      </InputOTP>
    </div>
  )
}

export default function Overview() {
  return (
    <div className="@container flex w-full flex-col gap-8">
      <Large />
      <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] justify-items-center gap-x-4 gap-y-6 @3xl:grid-cols-[repeat(4,minmax(0,1fr))]">
        <Cell caption="Empty">
          <Four label="Empty" />
        </Cell>
        <Cell caption="Hover">
          <Pinned value="" force="hover" />
        </Cell>
        <Cell caption="Focus">
          <Pinned value="" active={0} />
        </Cell>
        <Cell caption="Typing">
          <Pinned value="MU9" active={3} />
        </Cell>
        <Cell caption="Filled">
          <Four label="Filled" value="MU97" />
        </Cell>
        <Cell caption="Invalid">
          <Four label="Invalid" value="MU97" invalid />
        </Cell>
        <Cell caption="Disabled">
          <Four label="Disabled" value="MU97" disabled />
        </Cell>
      </div>
    </div>
  )
}
