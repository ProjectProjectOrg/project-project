import { useAtomSet, useAtomValue } from "@effect/atom-react"
import type { UserInvitation } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { LogOut, MailCheck } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { getRouteApi } from "@tanstack/react-router"
import * as Exit from "effect/Exit"
import * as Match from "effect/Match"
import * as Result from "effect/reactivity/AsyncResult"
import { useCallback, useEffect, useRef, useState } from "react"

import { logout, setActiveOrganization } from "@/features/auth/atoms/auth"
import {
  acceptInvitation,
  rejectInvitation
} from "@/features/organizations/atoms/invitations"
import {
  invitationInviterDetail,
  invitationRoleLabel,
  pickActiveInvitation
} from "@/features/organizations/lib/invitations"
import { errorMessage } from "@/lib/errorMessage"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

const routeApi = getRouteApi("/welcome")

type AcceptInvitation = (input: void) => Promise<Exit.Exit<unknown, unknown>>

export function WelcomeInviteList({
  invites,
  onJoining
}: {
  invites: ReadonlyArray<UserInvitation>
  onJoining: (joining: boolean) => void
}) {
  const navigate = routeApi.useNavigate()
  const activateOrg = useAtomSet(setActiveOrganization, {
    mode: "promiseExit"
  })
  const signOut = useAtomSet(logout)
  const [pageError, setPageError] = useState<string | null>(null)
  const [acceptingAll, setAcceptingAll] = useState(false)
  const acceptingAllRef = useRef(false)
  const accepts = useRef(new Map<string, AcceptInvitation>())

  const registerAccept = useCallback(
    (invitationId: string, accept: AcceptInvitation) => {
      accepts.current.set(invitationId, accept)
      return () => {
        accepts.current.delete(invitationId)
      }
    },
    []
  )

  const enterOrg = useCallback(
    async (accepted: ReadonlyArray<UserInvitation>) => {
      const active = pickActiveInvitation(accepted)
      if (active && Exit.isSuccess(await activateOrg(active.orgSlug))) {
        await navigate({
          to: "/orgs/$orgSlug",
          params: { orgSlug: active.orgSlug },
          replace: true
        })
        return
      }
      setPageError(m.auth_invites_accept_all_error())
      onJoining(false)
    },
    [activateOrg, navigate, onJoining]
  )

  const onAcceptAll = async () => {
    if (acceptingAllRef.current) return
    acceptingAllRef.current = true
    setAcceptingAll(true)
    setPageError(null)
    onJoining(true)
    await acceptAll().finally(() => {
      acceptingAllRef.current = false
      setAcceptingAll(false)
    })
  }

  const acceptAll = async () => {
    const entries = [...accepts.current.entries()]
    const exits = await Promise.all(entries.map(([, accept]) => accept()))
    const acceptedIds = new Set(
      entries.flatMap(([invitationId], index) =>
        Exit.isSuccess(exits[index]) ? [invitationId] : []
      )
    )
    await enterOrg(invites.filter((invite) => acceptedIds.has(invite.id)))
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <h1 className="text-display font-bold text-foreground">
          {m.auth_invites_title()}
        </h1>
        <p className="text-body leading-6 text-muted-foreground">
          {m.auth_invites_body()}
        </p>
      </div>
      <ul className="overflow-hidden rounded-xl border border-border surface-background">
        {invites.map((invite) => (
          <InviteRow
            key={invite.id}
            invite={invite}
            registerAccept={registerAccept}
            onJoining={onJoining}
            onAccepted={enterOrg}
          />
        ))}
      </ul>
      {pageError ? (
        <p className="text-body text-destructive">{pageError}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {invites.length > 1 ? (
          <Button
            type="button"
            leadingIcon={MailCheck}
            loading={acceptingAll}
            disabled={acceptingAll}
            onClick={onAcceptAll}
          >
            {m.auth_invites_accept_all_button()}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="tertiary"
          leadingIcon={LogOut}
          onClick={() => signOut()}
        >
          {m.auth_welcome_sign_out_button()}
        </Button>
      </div>
    </div>
  )
}

function InviteRow({
  invite,
  registerAccept,
  onJoining,
  onAccepted
}: {
  invite: UserInvitation
  registerAccept: (invitationId: string, accept: AcceptInvitation) => () => void
  onJoining: (joining: boolean) => void
  onAccepted: (accepted: ReadonlyArray<UserInvitation>) => Promise<void>
}) {
  const mutationKey = { invitationId: invite.id }
  const accept = useAtomSet(acceptInvitation(mutationKey), {
    mode: "promiseExit"
  })
  const acceptState = useAtomValue(acceptInvitation(mutationKey))
  const reject = useAtomSet(rejectInvitation(mutationKey), {
    mode: "promiseExit"
  })
  const rejectState = useAtomValue(rejectInvitation(mutationKey))
  const accepting = acceptState.waiting
  const declining = rejectState.waiting
  const acceptError = mutationErrorText(
    acceptState,
    (error) =>
      Match.value(error).pipe(
        Match.tag("InvitationNotAcceptable", (error) => errorMessage(error)),
        Match.orElse(() => m.auth_invites_accept_row_error())
      ),
    m.auth_invites_accept_row_error
  )
  const declineFailed = Result.isFailure(rejectState)

  useEffect(
    () => registerAccept(invite.id, accept),
    [registerAccept, invite.id, accept]
  )

  const onAccept = async () => {
    onJoining(true)
    const exit = await accept()
    if (Exit.isFailure(exit)) {
      onJoining(false)
      return
    }
    await onAccepted([invite])
  }

  const initial = invite.orgName.trim().charAt(0).toUpperCase() || "·"

  return (
    <li
      className={cn(
        "group flex flex-wrap items-start gap-3 border-b border-border px-4 py-3.5 transition-colors last:border-b-0 hover:surface-lit sm:items-center sm:gap-4",
        (accepting || declining) && "animate-pulse"
      )}
    >
      <div
        aria-hidden
        className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted ring-1 ring-border ring-inset"
      >
        <span className="text-title leading-none font-semibold text-foreground tabular-nums">
          {initial}
        </span>
      </div>
      <div className="min-w-0 flex-1 basis-48 space-y-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-body leading-5 font-semibold text-foreground">
            {invite.orgName}
          </span>
          <span className="inline-flex shrink-0 items-center rounded bg-muted px-1.5 py-px text-micro leading-normal text-muted-foreground capitalize">
            {invitationRoleLabel(invite.role)}
          </span>
        </div>
        <div className="truncate text-caption leading-5 text-muted-foreground">
          {invitationInviterDetail(invite.inviterEmail)}
        </div>
        {acceptError ? (
          <div className="pt-1 text-caption leading-5 text-destructive">
            {acceptError}
          </div>
        ) : null}
        {declineFailed ? (
          <div className="pt-1 text-caption leading-5 text-destructive">
            {m.auth_invites_decline_row_error()}
          </div>
        ) : null}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1 self-center">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={declining || accepting}
          loading={declining}
          onClick={() => void reject()}
        >
          {m.auth_invites_decline_button()}
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          loading={accepting}
          disabled={declining || accepting}
          onClick={onAccept}
        >
          {m.auth_invites_accept_button()}
        </Button>
      </div>
    </li>
  )
}
