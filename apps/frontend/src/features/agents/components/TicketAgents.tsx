import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react"
import type {
  AgentStart,
  T3CodeCapabilities,
  T3CodeModelSelection,
  TicketId
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import { T3CodeMark } from "@pp/ui/icons"
import { LogoLoader } from "@pp/ui/logo"
import * as Cause from "effect/Cause"
import * as DateTime from "effect/DateTime"
import * as Result from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"

import {
  lastAgentStart,
  startAgentAtom,
  ticketAgents
} from "@/features/agents/atoms/agents"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  t3codeCapabilitiesAtom,
  t3codeCapabilitiesRequest
} from "@/features/t3code/atoms/t3code"
import { effortLabel } from "@/features/t3code/components/EffortPane"
import { useT3CodeConnected } from "@/features/t3code/components/T3CodeStartWarmer"
import { chosenEffort, modelName } from "@/features/t3code/lib/launchOptions"
import { ticketRequest } from "@/features/tickets/atoms/ticketDetail"
import { useOpenTicketPage } from "@/features/tickets/components/ticket-menu/useOpenTicketPage"
import { MetaRow } from "@/features/tickets/components/ticket-page/MetaRow"
import { TimelineTime } from "@/features/tickets/components/TimelineTime"
import { errorMessage } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

const markClass = "h-2.5 w-auto shrink-0 text-muted-foreground"

const agentName = (
  capabilities: T3CodeCapabilities | null,
  selection: T3CodeModelSelection | null
) =>
  selection === null
    ? m.t3code_launch_model_default()
    : modelName(capabilities, selection)

const agentDetail = (
  capabilities: T3CodeCapabilities | null,
  selection: T3CodeModelSelection | null
) => {
  const effort =
    capabilities === null ? null : chosenEffort(capabilities, selection)
  const name = agentName(capabilities, selection)
  return effort === null ? name : `${name} · ${effortLabel(effort)}`
}

const NO_STARTS: ReadonlyArray<AgentStart> = []

type TicketAgentsProps = Readonly<{ ticketId: TicketId; archived: boolean }>

export function TicketAgents(props: TicketAgentsProps) {
  const connected = useT3CodeConnected()
  return connected ? <ConnectedAgents {...props} /> : null
}

function ConnectedAgents({ ticketId, archived }: TicketAgentsProps) {
  const { orgSlug, slug } = useProjectRoute()
  const req = ticketRequest(orgSlug, slug, ticketId)
  const startsResult = useAtomValue(ticketAgents(req))
  const reload = useAtomRefresh(ticketAgents(req))
  const starts = Result.isSuccess(startsResult) ? startsResult.value : NO_STARTS
  const attempt = useAtomValue(startAgentAtom(req))
  const start = useAtomSet(startAgentAtom(req))
  const last = useAtomValue(lastAgentStart(req))
  const capabilitiesResult = useAtomValue(
    t3codeCapabilitiesAtom(t3codeCapabilitiesRequest())
  )
  const capabilities = Result.isSuccess(capabilitiesResult)
    ? capabilitiesResult.value
    : null
  const openPage = useOpenTicketPage(ticketId)
  const busy = attempt.waiting
  const failed = !busy && Result.isFailure(attempt) && last !== null
  if (archived && starts.length === 0 && Result.isSuccess(startsResult))
    return null
  return (
    <MetaRow inset="control" label={m.agents_title()}>
      {busy && last !== null ? (
        <p
          aria-live="polite"
          className="flex h-7 w-full min-w-0 items-center gap-2 px-2.5 text-muted-foreground"
        >
          <LogoLoader tone="current" className="size-3.5 shrink-0" />
          <span className="truncate">
            {m.agents_starting({
              model: agentName(capabilities, last.modelSelection)
            })}
          </span>
        </p>
      ) : null}
      {failed && Result.isFailure(attempt) ? (
        <div role="alert" className="flex flex-col items-start gap-1 px-2.5">
          <p className="text-caption text-destructive">
            {errorMessage(Cause.squash(attempt.cause))}
          </p>
          <span className="-ml-2.5 flex gap-1">
            <Button variant="ghost" size="sm" onClick={() => start(last.input)}>
              {m.agents_retry()}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              tone="muted"
              onClick={() => start(Atom.Reset)}
            >
              {m.agents_dismiss()}
            </Button>
          </span>
        </div>
      ) : null}
      {Result.isFailure(startsResult) ? (
        <div role="alert" className="flex flex-col items-start gap-1 px-2.5">
          <p className="text-caption text-destructive">
            {errorMessage(Cause.squash(startsResult.cause))}
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2.5"
            onClick={reload}
          >
            {m.agents_retry()}
          </Button>
        </div>
      ) : (
        <AgentThreads starts={starts} capabilities={capabilities} />
      )}
      {archived ? null : (
        <Button
          variant="ghost"
          size="sm"
          tone="muted"
          onClick={() => openPage("ticketAgent")}
        >
          {starts.length === 0 && !busy && !failed
            ? m.agents_start()
            : m.agents_start_another()}
        </Button>
      )}
    </MetaRow>
  )
}

function AgentThreads({
  starts,
  capabilities
}: Readonly<{
  starts: ReadonlyArray<AgentStart>
  capabilities: T3CodeCapabilities | null
}>) {
  return starts.map((start) => (
    <AgentThread
      key={start.threadId}
      start={start}
      capabilities={capabilities}
    />
  ))
}

function AgentThread({
  start,
  capabilities
}: Readonly<{
  start: AgentStart
  capabilities: T3CodeCapabilities | null
}>) {
  const name = agentName(capabilities, start.modelSelection)
  const at = DateTime.toDate(start.startedAt)
  const content = (
    <>
      <T3CodeMark className={markClass} />
      <span
        className="min-w-0 flex-1 truncate text-left"
        title={agentDetail(capabilities, start.modelSelection)}
      >
        {name}
      </span>
      <TimelineTime
        at={at}
        className="text-caption group-hover/reveal:hidden group-focus-visible/reveal:hidden"
      />
    </>
  )
  if (start.link === null) {
    return (
      <p className="flex h-7 w-full min-w-0 items-center gap-2 px-2.5">
        {content}
      </p>
    )
  }
  return (
    <Button
      variant="ghost"
      size="sm"
      className="group/reveal w-full justify-start"
      render={
        <a
          href={start.link}
          target="_blank"
          rel="noreferrer"
          aria-label={m.t3code_agents_open({ model: name })}
        />
      }
    >
      {content}
      <span className="hidden text-caption text-muted-foreground group-hover/reveal:inline group-focus-visible/reveal:inline">
        {m.t3code_agents_open_short()}
      </span>
    </Button>
  )
}
