import { useAtomSet, useAtomValue } from "@effect/atom-react"
import { type T3CodeTicketStart, ticketPromptValues } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Composer } from "@pp/ui/composer"
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Match from "effect/Match"
import * as Random from "effect/Random"
import * as Result from "effect/reactivity/AsyncResult"
import { type FormEvent, useState } from "react"

import {
  startT3CodeTicketAtom,
  t3codeCapabilitiesAtom,
  t3codeCapabilitiesRequest,
  t3codeLaunchSettingsAtom,
  t3codeLaunchSettingsRequest,
  t3codeOrgProjectsAtom,
  t3codeOrgProjectsRequest,
  t3codeProfileAtom,
  t3codeProfileRequest
} from "@/features/t3code/atoms/t3code"
import {
  StartReadiness,
  startReadiness
} from "@/features/t3code/lib/startReadiness"
import {
  ticketDetail,
  ticketRequest
} from "@/features/tickets/atoms/ticketDetail"
import type { TicketPageProps } from "@/features/tickets/components/command-pages/TicketFieldCommands"
import { TicketIdText } from "@/features/tickets/components/TicketIdText"
import { ticketUrl } from "@/features/tickets/lib/ticketClipboard"
import { errorMessage } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

import { PromptEditor } from "./prompt-editor/PromptEditor"
import { type StartChoices, StartFields } from "./StartFields"

const SETTINGS_PATH = "/settings/profile/connections/t3code"

const valueOf = <A, E>(result: Result.AsyncResult<A, E>) =>
  Result.isSuccess(result) ? result.value : null

// One per visit: a retry after a failure reuses it, so a retry never makes
// a second thread. It only has to be unique among the member's own starts.
const newRequestId = () =>
  Effect.runSync(
    Effect.map(
      Effect.all([Random.next, Random.next]),
      ([a, b]) => `start-${a.toString(36).slice(2)}${b.toString(36).slice(2)}`
    )
  )

/** What's in the way of starting, and the button that fixes it. */
const blocker = (readiness: StartReadiness) =>
  Match.value(readiness).pipe(
    Match.tagsExhaustive({
      ready: () => null,
      notConnected: () => ({
        reason: m.t3code_error_not_connected(),
        fix: m.t3code_start_fix_connect()
      }),
      reconnect: ({ reason }) => ({
        reason:
          reason === "expired"
            ? m.t3code_error_reconnect_expired()
            : m.t3code_error_reconnect_revoked(),
        fix: m.t3code_start_fix_reconnect()
      }),
      readOnly: () => ({
        reason: m.t3code_error_cannot_start_threads(),
        fix: m.t3code_start_fix_access()
      }),
      // Picking a project in the tray is enough, so no button.
      noProject: () => ({ reason: m.t3code_start_pick_project(), fix: null })
    })
  )

/**
 * "Start in T3 Code" in cmd+k: a composer like New ticket. It opens on the
 * member's prompt with the caret where `{{instructions}}` was, so they can
 * add a note or change the prompt; the tray's chips change where and how
 * this start runs. None of it touches their settings. What's in the way
 * shows before anything is sent.
 */
export function TicketT3CodeStartPage({
  ticket,
  context,
  env
}: TicketPageProps) {
  const profile = valueOf(
    useAtomValue(t3codeProfileAtom(t3codeProfileRequest()))
  )
  const projects = valueOf(
    useAtomValue(
      t3codeOrgProjectsAtom(t3codeOrgProjectsRequest(ticket.orgSlug))
    )
  )
  const settings = valueOf(
    useAtomValue(t3codeLaunchSettingsAtom(t3codeLaunchSettingsRequest()))
  )
  const capabilities = valueOf(
    useAtomValue(t3codeCapabilitiesAtom(t3codeCapabilitiesRequest()))
  )
  const detail = valueOf(
    useAtomValue(
      ticketDetail(ticketRequest(ticket.orgSlug, ticket.slug, ticket.ticketId))
    )
  )
  const start = useAtomSet(startT3CodeTicketAtom, { mode: "promiseExit" })
  // Null until edited: the prompt as it opened is the member's template.
  const [prompt, setPrompt] = useState<string | null>(null)
  const [clientRequestId] = useState(newRequestId)
  const [overrides, setOverrides] = useState<Partial<StartChoices>>({})
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [started, setStarted] = useState<T3CodeTicketStart | null>(null)

  const readiness =
    profile === null ? null : startReadiness(profile, projects, ticket.slug)
  const choices: StartChoices = {
    t3Project:
      overrides.t3Project ??
      (readiness !== null && StartReadiness.$is("ready")(readiness)
        ? readiness.t3Project
        : null),
    modelSelection:
      overrides.modelSelection === undefined
        ? (settings?.modelSelection ?? null)
        : overrides.modelSelection,
    workspace: overrides.workspace ?? settings?.workspace ?? "worktree"
  }
  const blocked =
    readiness === null ||
    (StartReadiness.$is("noProject")(readiness) && choices.t3Project !== null)
      ? null
      : blocker(readiness)
  const canStart = blocked === null && !busy && started === null

  const openSettings = () => {
    env.navigate(SETTINGS_PATH)
    env.close()
  }

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (!canStart) return
    setBusy(true)
    setFailure(null)
    const exit = await start({
      orgSlug: ticket.orgSlug,
      slug: ticket.slug,
      ticketId: ticket.ticketId,
      clientRequestId,
      overrides: {
        promptTemplate: prompt ?? undefined,
        t3Project: overrides.t3Project ?? undefined,
        modelSelection: overrides.modelSelection,
        workspace: overrides.workspace
      }
    })
    setBusy(false)
    if (Exit.isSuccess(exit)) setStarted(exit.value)
    else setFailure(errorMessage(Cause.squash(exit.cause)))
  }

  const values =
    detail === null
      ? null
      : ticketPromptValues(detail, {
          url: ticketUrl(ticket, detail.id),
          projectName: context.project?.name ?? ticket.slug
        })

  return (
    <form onSubmit={submit} className="flex flex-col">
      <Composer.Header>
        <h2 className="truncate text-body font-normal text-muted-foreground">
          <TicketIdText id={ticket.ticketId}>
            {m.t3code_start_title({ id: ticket.ticketId })}
          </TicketIdText>
        </h2>
      </Composer.Header>
      <Composer.Body>
        {/* The settings are preloaded on intent; until they're in, an
            empty editor of the same height keeps the composer still. */}
        {settings === null ? (
          <div className="min-h-24" />
        ) : (
          <PromptEditor
            variant="start"
            value={settings.promptTemplate ?? settings.defaultPromptTemplate}
            label={m.t3code_start_prompt_label()}
            values={values}
            editable={!busy && started === null}
            onChange={setPrompt}
            onSubmit={() => void submit()}
          />
        )}
      </Composer.Body>
      <Composer.Error>
        {started === null ? (failure ?? blocked?.reason ?? null) : null}
      </Composer.Error>
      <Composer.Tray>
        <Composer.Fields>
          <StartFields
            orgSlug={ticket.orgSlug}
            choices={choices}
            projects={projects}
            capabilities={capabilities}
            onChange={(patch) =>
              setOverrides((current) => ({ ...current, ...patch }))
            }
          />
        </Composer.Fields>
        <Composer.Footer>
          <Composer.Hint>
            {started === null
              ? m.t3code_start_hint()
              : m.t3code_start_started({ project: started.t3ProjectTitle })}
          </Composer.Hint>
          <Composer.Actions>
            {started !== null ? (
              <>
                {started.link === null ? null : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      if (started.link !== null) {
                        window.open(started.link, "_blank", "noreferrer")
                      }
                    }}
                  >
                    {m.t3code_start_open_thread()}
                  </Button>
                )}
                <Button type="button" size="sm" onClick={env.close}>
                  {m.t3code_start_done()}
                </Button>
              </>
            ) : (
              <>
                {/* Like New ticket's composer: Cancel closes, whether it
                    opened from a ticket's menu, its shortcut or cmd+k. */}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={env.close}
                >
                  {m.common_cancel_button()}
                </Button>
                {blocked?.fix == null ? (
                  <Button type="submit" size="sm" disabled={!canStart}>
                    {busy ? m.t3code_start_starting() : m.t3code_start_submit()}
                  </Button>
                ) : (
                  <Button type="button" size="sm" onClick={openSettings}>
                    {blocked.fix}
                  </Button>
                )}
              </>
            )}
          </Composer.Actions>
        </Composer.Footer>
      </Composer.Tray>
    </form>
  )
}
