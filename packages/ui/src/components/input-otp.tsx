import {
  OTPInput,
  OTPInputContext,
  REGEXP_ONLY_DIGITS_AND_CHARS
} from "input-otp"
import {
  AnimatePresence,
  LayoutGroup,
  m as motion,
  useReducedMotion
} from "motion/react"
import { useContext, useId, type ComponentProps } from "react"

import { spring } from "../lib/springs"
import { cn } from "../lib/utils"

function InputOTP({
  containerClassName,
  className,
  ...props
}: ComponentProps<typeof OTPInput>) {
  // Its own layout group, so the focus ring glides between this field's
  // slots only.
  return (
    <LayoutGroup id={useId()}>
      <OTPInput
        data-slot="input-otp"
        containerClassName={cn(
          "group/otp flex items-center gap-2 has-disabled:cursor-not-allowed has-disabled:opacity-50",
          containerClassName
        )}
        className={cn("disabled:cursor-not-allowed", className)}
        {...props}
      />
    </LayoutGroup>
  )
}

function InputOTPGroup({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="input-otp-group"
      className={cn("flex items-center gap-1.5", className)}
      {...props}
    />
  )
}

// A key-shaped cell: Input's field, line and tints. The focus ring is one
// element that glides to the slot the next character goes in; a character
// rises in, and sinks out when it's deleted.
function InputOTPSlot({
  index,
  className,
  ...props
}: ComponentProps<"div"> & Readonly<{ index: number }>) {
  const { slots } = useContext(OTPInputContext)
  const reduce = useReducedMotion() ?? false
  const slot = slots[index]
  if (slot === undefined) return null
  const hidden = reduce
    ? { opacity: 0 }
    : { opacity: 0, y: 6, filter: "blur(3px)" }

  return (
    <div
      data-slot="input-otp-slot"
      data-active={slot.isActive}
      className={cn(
        "relative flex h-9 w-8 items-center justify-center rounded-[12px] border border-(--field-line) bg-field text-body font-semibold text-foreground tabular-nums [corner-shape:var(--button-corner)]",
        "transition-[box-shadow] duration-150 group-hover/otp:shadow-[inset_0_0_0_100vmax_var(--field-hover)] group-hover/otp:duration-0 group-has-disabled/otp:shadow-none",
        "data-[active=true]:shadow-[inset_0_0_0_100vmax_var(--field-focus)]",
        "group-has-aria-invalid/otp:border-destructive",
        className
      )}
      {...props}
    >
      <AnimatePresence initial={false} mode="popLayout">
        {slot.char === null ? null : (
          <motion.span
            key={slot.char}
            initial={hidden}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ ...hidden, transition: spring.moderate.exit }}
            transition={spring.moderate}
          >
            {slot.char}
          </motion.span>
        )}
      </AnimatePresence>
      {slot.hasFakeCaret ? (
        <span
          aria-hidden
          className="pointer-events-none absolute h-4 w-px animate-[caret-blink_1.2s_ease-out_infinite] bg-foreground"
        />
      ) : null}
      {slot.isActive ? (
        <motion.span
          aria-hidden
          layoutId="input-otp-ring"
          transition={reduce ? { duration: 0 } : spring.moderate}
          className="pointer-events-none absolute -inset-[4px] rounded-[15px] border-2 border-(--ring) [corner-shape:var(--button-corner)] group-has-aria-invalid/otp:border-destructive"
        />
      ) : null}
    </div>
  )
}

function InputOTPSeparator({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="input-otp-separator"
      aria-hidden
      className={cn("h-0.5 w-2 rounded-full bg-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
  REGEXP_ONLY_DIGITS_AND_CHARS
}
