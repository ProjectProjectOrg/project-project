import { useAtomSet, useAtomValue } from "@effect/atom-react"
import type { DeviceSignIn } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { cn } from "@pp/ui/lib/utils"
import { Navigate } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import { useState } from "react"

import { me } from "@/features/auth/atoms/auth"
import {
  decideDeviceSignInAtom,
  deviceSignInAtom,
  deviceSignInRequest,
  type DeviceSignInRequest
} from "@/features/oauth/atoms/deviceSignIn"
import { OauthShell } from "@/features/oauth/components/OauthShell"
import { DeviceCodeForm } from "@/features/oauth/forms/device-code"
import { describeCause, errorMessage } from "@/lib/errorMessage"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

export function DeviceSignInPage() {
  const viewer = useAtomValue(me())
  const [userCode, setUserCode] = useState<string | null>(null)

  if (Result.isFailure(viewer)) {
    return <Navigate to="/login" search={{ redirect: "/device" }} />
  }

  if (userCode === null) {
    return (
      <OauthShell title={m.auth_device_title()}>
        <DeviceCodeForm onSubmit={setUserCode} />
      </OauthShell>
    )
  }

  return (
    <DeviceReview
      userCode={userCode}
      onEnterAnother={() => setUserCode(null)}
    />
  )
}

function DeviceReview({
  userCode,
  onEnterAnother
}: Readonly<{ userCode: string; onEnterAnother: () => void }>) {
  const req = deviceSignInRequest(userCode)
  const signIn = useAtomValue(deviceSignInAtom(req))
  const error = mutationErrorText(
    useAtomValue(decideDeviceSignInAtom(req)),
    errorMessage,
    m.auth_device_error_retry
  )

  return Result.match(signIn, {
    onInitial: () => <OauthShell title={m.auth_device_title()} />,
    onFailure: ({ cause }) => (
      <OauthShell title={m.auth_device_title()}>
        <p
          role="alert"
          className="text-center text-body leading-relaxed text-destructive"
        >
          {describeCause(cause)}
        </p>
        <Button
          variant="tertiary"
          size="lg"
          className="w-full"
          onClick={onEnterAnother}
        >
          {m.auth_device_enter_another()}
        </Button>
      </OauthShell>
    ),
    onSuccess: ({ value, waiting }) => (
      <DeviceDecision
        req={req}
        signIn={value}
        waiting={waiting}
        error={error}
      />
    )
  })
}

type DecisionProps = Readonly<{
  req: DeviceSignInRequest
  signIn: DeviceSignIn
  waiting: boolean
  error: string | null
}>

function DeviceDecision({ req, signIn, waiting, error }: DecisionProps) {
  const decidedClass = cn(
    "text-center text-body text-muted-foreground",
    waiting && "animate-pulse"
  )
  switch (signIn.status) {
    case "approved":
      return (
        <OauthShell title={m.auth_device_approved_title()}>
          <p className={decidedClass}>{m.auth_device_approved_body()}</p>
        </OauthShell>
      )
    case "denied":
      return (
        <OauthShell title={m.auth_device_denied_title()}>
          <p className={decidedClass}>{m.auth_device_denied_body()}</p>
        </OauthShell>
      )
    case "pending":
      return <DeviceApproval req={req} signIn={signIn} error={error} />
    default: {
      const _exhaustive: never = signIn.status
      return _exhaustive
    }
  }
}

function DeviceApproval({
  req,
  signIn,
  error
}: Omit<DecisionProps, "waiting">) {
  const decide = useAtomSet(decideDeviceSignInAtom(req))
  const client =
    signIn.clientName?.trim() || m.auth_oauth_consent_client_fallback()
  const onDecide = (approve: boolean) =>
    decide({ userCode: signIn.userCode, approve })

  const capabilities = [
    m.auth_oauth_consent_capability_read(),
    m.auth_oauth_consent_capability_write_tickets(),
    m.auth_oauth_consent_capability_write_comments(),
    m.auth_oauth_consent_capability_attach_branch()
  ]

  return (
    <OauthShell title={m.auth_device_title()}>
      <p className="text-center text-body wrap-anywhere text-muted-foreground">
        {m.auth_device_review_body({ client })}
      </p>
      <div className="flex w-full flex-col gap-2">
        <p className="text-body font-semibold text-foreground">
          {m.auth_oauth_consent_capabilities_heading()}
        </p>
        <ul className="w-full space-y-1.5 rounded-xl bg-background/60 p-3 text-body text-foreground">
          {capabilities.map((label) => (
            <li key={label} className="flex items-start gap-2">
              <span aria-hidden className="mt-1.25 text-muted-foreground">
                ·
              </span>
              <span>{label}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex w-full flex-col gap-2">
        <Button onClick={() => onDecide(true)} size="lg" className="w-full">
          {m.auth_device_approve_button()}
        </Button>
        <Button
          variant="tertiary"
          onClick={() => onDecide(false)}
          size="lg"
          className="w-full"
        >
          {m.auth_device_deny_button()}
        </Button>
      </div>

      {error ? (
        <p
          role="alert"
          className="text-center text-caption leading-relaxed text-destructive"
        >
          {error}
        </p>
      ) : (
        <p className="text-center text-micro leading-relaxed text-muted-foreground">
          {m.auth_device_warning()}
        </p>
      )}
    </OauthShell>
  )
}
