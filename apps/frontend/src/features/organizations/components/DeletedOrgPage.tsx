import { useAtomSet, useAtomValue } from "@effect/atom-react"
import type { OrgDetail } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { DitherShell } from "@pp/ui/dither-shell"
import { useRouter } from "@tanstack/react-router"
import * as Cause from "effect/Cause"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import { useState } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import {
  orgDetail,
  orgRequest,
  restoreOrg
} from "@/features/organizations/atoms/orgs"
import { useOrgActor } from "@/hooks/useActor"
import { dateLocale } from "@/lib/dateLocale"
import { perLocale } from "@/lib/perLocale"
import { m } from "@/paraglide/messages"

const longDate = perLocale(Intl.DateTimeFormat, { dateStyle: "long" })

const formatDate = (date: Date) => longDate(dateLocale()).format(date)

export function DeletedOrgPage({ orgSlug }: { orgSlug: string }) {
  const result = useAtomValue(orgDetail(orgRequest(orgSlug)))

  return (
    <AsyncView
      result={result}
      contained
      onInitial={() => (
        <DitherShell contained animated>
          {null}
        </DitherShell>
      )}
      onSuccess={({ value }) => <DeletedBody orgSlug={orgSlug} org={value} />}
    />
  )
}

function DeletedBody({ orgSlug, org }: { orgSlug: string; org: OrgDetail }) {
  const router = useRouter()
  const restore = useAtomSet(restoreOrg(orgRequest(orgSlug)), {
    mode: "promiseExit"
  })
  const restoreState = useAtomValue(restoreOrg(orgRequest(orgSlug)))
  const [error, setError] = useState<string | null>(null)

  const restoring = restoreState.waiting
  const canRestore = useOrgActor(orgSlug).call("org", "restore")

  async function onRestore() {
    setError(null)
    const exit = await restore()
    if (Exit.isSuccess(exit)) {
      await router.invalidate()
      await router.navigate({ to: "/orgs/$orgSlug", params: { orgSlug } })
      return
    }
    const failure = Cause.findErrorOption(exit.cause)
    const graceExpired =
      Option.isSome(failure) &&
      Predicate.isTagged(failure.value, "OrgRestoreRejected") &&
      failure.value.kind === "grace_expired"
    setError(
      graceExpired
        ? m.org_deleted_restore_grace_expired()
        : m.org_deleted_restore_error()
    )
  }

  return (
    <DitherShell contained animated>
      <div className="relative flex max-w-[42ch] flex-col items-center gap-3 px-8 pt-10 text-center">
        <span className="text-body text-muted-foreground tabular-nums">
          {org.slug}
        </span>
        <h1 className="text-display font-bold text-foreground">
          {m.org_deleted_page_title()}
        </h1>
        <p className="text-body leading-relaxed text-muted-foreground">
          {org.deletedAt
            ? m.org_deleted_page_body({ date: formatDate(org.deletedAt) })
            : m.org_deleted_page_title()}
        </p>
        {org.purgeAt ? (
          <p className="text-body leading-relaxed text-muted-foreground">
            {m.org_deleted_purge_notice({ date: formatDate(org.purgeAt) })}
          </p>
        ) : null}
      </div>

      {canRestore ? (
        <div className="relative mx-auto flex w-full max-w-xs flex-col gap-2 px-8 pt-4 pb-8">
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            disabled={restoring}
            onClick={() => void onRestore()}
          >
            {restoring
              ? m.org_deleted_restore_in_progress()
              : m.org_deleted_restore_button()}
          </Button>
          {error ? (
            <p className="text-center text-body text-destructive">{error}</p>
          ) : null}
        </div>
      ) : null}
    </DitherShell>
  )
}
