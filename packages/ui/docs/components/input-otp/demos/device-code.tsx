import { Button } from "@pp/ui/button"
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
  REGEXP_ONLY_DIGITS_AND_CHARS
} from "@pp/ui/input-otp"
import { useState } from "react"

// The /device page: the code `pp login --device` prints, in two groups of
// four. Pasting "mu97-fbcw" fills every slot.
export default function DeviceCode() {
  const [value, setValue] = useState("")
  const [error, setError] = useState(false)
  return (
    <form
      noValidate
      className="mx-auto flex w-full max-w-80 flex-col items-center gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        setError(value.length < 8)
      }}
    >
      {/* The error takes the description's place, so nothing moves. */}
      <p
        role={error ? "alert" : undefined}
        className={
          error
            ? "text-center text-body text-destructive"
            : "text-center text-body text-muted-foreground"
        }
      >
        {error
          ? "Enter all 8 characters of the code."
          : "Enter the code that pp login --device shows in your terminal."}
      </p>
      <InputOTP
        maxLength={8}
        value={value}
        onChange={(next) => {
          setValue(next.toUpperCase())
          setError(false)
        }}
        pattern={REGEXP_ONLY_DIGITS_AND_CHARS}
        pasteTransformer={(pasted) => pasted.replace(/[^a-z0-9]/giu, "")}
        aria-label="Code from your terminal"
        aria-invalid={error}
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
      <Button type="submit" size="lg" className="w-full">
        Continue
      </Button>
    </form>
  )
}
