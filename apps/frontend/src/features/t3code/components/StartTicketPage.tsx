import { useAtomSet, useAtomValue } from "@effect/atom-react"
import { type StartAgentInput, ticketPromptValues } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Composer } from "@pp/ui/composer"
import { T3CodeMark } from "@pp/ui/icons"
import * as Effect from "effect/Effect"
import * as Match from "effect/Match"
import * as Random from "effect/Random"
import * as Result from "effect/reactivity/AsyncResult"
import { type FormEvent, useState } from "react"

import { lastAgentStart, startAgentAtom } from "@/features/agents/atoms/agents"
import { withInstructions } from "@/features/agents/lib/startPrompt"
import {
  t3codeCapabilitiesAtom,
  t3codeCapabilitiesRequest,
  t3codeLaunchSettingsAtom,
  t3codeLaunchSettingsRequest,
  t3codeOrgProjectsAtom,
  t3codeOrgProjectsRequest,
  t3codeProfileAtom,
  t3codeProfileRequest
} from "@/features/t3code/atoms/t3code"
import { offeredModel } from "@/features/t3code/lib/launchOptions"
import {
  StartReadiness,
  startReadiness
} from "@/features/t3code/lib/startReadiness"
import {
  ticketDetail,
  ticketRequest
} from "@/features/tickets/atoms/ticketDetail"
import { openTicket } from "@/features/tickets/commands"
import type { TicketPageProps } from "@/features/tickets/components/command-pages/TicketFieldCommands"
import { TicketIdText } from "@/features/tickets/components/TicketIdText"
import { ticketUrl } from "@/features/tickets/lib/ticketClipboard"
import { m } from "@/paraglide/messages"

import { PromptEditor } from "./prompt-editor/PromptEditor"
import { type StartChoices, StartFields } from "./StartFields"

const SETTINGS_PATH = "/settings/profile/connections/t3code"

const valueOf = <A, E>(result: Result.AsyncResult<A, E>) =>
  Result.isSuccess(result) ? result.value : null

const newRequestId = () =>
  Effect.runSync(
    Effect.map(
      Effect.all([Random.next, Random.next]),
      ([a, b]) => `start-${a.toString(36).slice(2)}${b.toString(36).slice(2)}`
    )
  )

type Draft = Readonly<{ mode: "note" | "full"; text: string }>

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
      noProject: () => ({ reason: m.t3code_start_pick_project(), fix: null })
    })
  )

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
  const detail = valueOf(
    useAtomValue(
      ticketDetail(ticketRequest(ticket.orgSlug, ticket.slug, ticket.ticketId))
    )
  )
  const req = ticketRequest(ticket.orgSlug, ticket.slug, ticket.ticketId)
  const start = useAtomSet(startAgentAtom(req))
  const starting = useAtomValue(startAgentAtom(req)).waiting
  const setLast = useAtomSet(lastAgentStart(req))
  const [draft, setDraft] = useState<Draft>({ mode: "note", text: "" })
  const [clientRequestId] = useState(newRequestId)
  const [overrides, setOverrides] = useState<Partial<StartChoices>>({})

  const readiness =
    profile === null ? null : startReadiness(profile, projects, ticket.slug)
  const t3Project =
    overrides.t3Project ??
    (readiness !== null && StartReadiness.$is("ready")(readiness)
      ? readiness.t3Project
      : null)
  const capabilities = valueOf(
    useAtomValue(
      t3codeCapabilitiesAtom(
        t3codeCapabilitiesRequest(t3Project?.environmentId)
      )
    )
  )
  const choices: StartChoices = {
    t3Project,
    modelSelection: offeredModel(
      capabilities,
      overrides.modelSelection === undefined
        ? (settings?.modelSelection ?? null)
        : overrides.modelSelection
    ),
    workspace: overrides.workspace ?? settings?.workspace ?? "worktree"
  }
  const blocked =
    readiness === null ||
    (StartReadiness.$is("noProject")(readiness) && choices.t3Project !== null)
      ? null
      : blocker(readiness)
  const template = settings?.promptTemplate ?? settings?.defaultPromptTemplate
  const canStart = blocked === null && template !== undefined && !starting

  const openSettings = () => {
    env.navigate(SETTINGS_PATH)
    env.close()
  }

  const promptTemplate = (template: string) => {
    if (draft.mode === "full") return draft.text
    const note = draft.text.trim()
    return note === "" ? undefined : withInstructions(template, note)
  }

  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    if (!canStart) return
    const input: StartAgentInput = {
      provider: "t3code",
      clientRequestId,
      promptTemplate: promptTemplate(template),
      t3Project: overrides.t3Project ?? undefined,
      modelSelection: overrides.modelSelection,
      workspace: overrides.workspace
    }
    setLast({ input, modelSelection: choices.modelSelection })
    start(input)
    openTicket(ticket, env)
  }

  const editFullPrompt = () => {
    if (template === undefined) return
    const note = draft.text.trim()
    setDraft({
      mode: "full",
      text: note === "" ? template : withInstructions(template, note)
    })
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
        <h2 className="flex min-w-0 items-center justify-between gap-3 text-body font-normal text-muted-foreground">
          <span className="truncate">
            <TicketIdText id={ticket.ticketId}>
              {m.t3code_start_title({ id: ticket.ticketId })}
            </TicketIdText>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-caption">
            {m.t3code_start_via()}
            <T3CodeMark
              role="img"
              aria-label={m.t3code_start_via_label()}
              className="h-2.5 w-auto"
            />
          </span>
        </h2>
      </Composer.Header>
      <Composer.Body>
        {settings === null || template === undefined ? (
          <div className="min-h-24" />
        ) : (
          <PromptEditor
            key={draft.mode}
            variant="start"
            value={draft.mode === "full" ? draft.text : ""}
            label={
              draft.mode === "full"
                ? m.t3code_start_prompt_label()
                : m.t3code_start_note_label()
            }
            placeholder={
              draft.mode === "note"
                ? m.t3code_start_note_placeholder()
                : undefined
            }
            values={values}
            editable
            onChange={(text) => setDraft({ mode: draft.mode, text })}
            onSubmit={submit}
          />
        )}
      </Composer.Body>
      <Composer.Error>{blocked?.reason ?? null}</Composer.Error>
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
          {draft.mode === "note" && template !== undefined ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={editFullPrompt}
            >
              {m.t3code_start_edit_full_prompt()}
            </Button>
          ) : null}
          <Composer.Actions>
            <Button type="button" variant="ghost" size="sm" onClick={env.close}>
              {m.common_cancel_button()}
            </Button>
            {blocked?.fix == null ? (
              <Button type="submit" size="sm" disabled={!canStart}>
                {m.t3code_start_submit()}
              </Button>
            ) : (
              <Button type="button" size="sm" onClick={openSettings}>
                {blocked.fix}
              </Button>
            )}
          </Composer.Actions>
        </Composer.Footer>
      </Composer.Tray>
    </form>
  )
}
