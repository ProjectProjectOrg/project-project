import { useAtomSet, useAtomValue } from "@effect/atom-react"
import {
  DEFAULT_WORK_TYPES,
  GroupId,
  TicketId,
  pickActiveSprint,
  pickEarliestPlannedSprint,
  type ActiveTimer,
  type Group
} from "@pp/shared"
import { Timer } from "@pp/ui/icons"
import { transitions } from "@pp/ui/lib/springs"
import { Popover, PopoverContent, PopoverTrigger } from "@pp/ui/popover"
import { Select, SelectTrigger } from "@pp/ui/select"
import { useLocation } from "@tanstack/react-router"
import * as DateTime from "effect/DateTime"
import * as Result from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import * as Schema from "effect/Schema"
import { m as motion, useReducedMotion } from "motion/react"
import { useEffect, useMemo, useState } from "react"

import {
  everhourProjectRequest,
  everhourProfileAtom,
  everhourProjectStatusAtom
} from "@/features/everhour/atoms/everhour"
import {
  activeTimerRequest,
  activeTimerAtom,
  sprintTimerRequest,
  startActiveTicketTimerAtom,
  startSprintTimerAtom,
  stopTimerAtom,
  ticketTimeRequest,
  workTypesForTicketAtom
} from "@/features/everhour/atoms/timeTracking"
import { TimeControls } from "@/features/everhour/components/TimeControls"
import { LogTimeForm } from "@/features/everhour/forms/log-time"
import {
  formatClock,
  timerEntryMotion,
  startSecondInterval
} from "@/features/everhour/lib/timer"
import {
  sprintList,
  sprintListRequest
} from "@/features/sprints/atoms/sprintList"
import { TicketIdText } from "@/features/tickets/components/TicketIdText"
import { mutationErrorText } from "@/lib/mutationError"
import * as m from "@/paraglide/messages"

const decodeGroupId = Schema.decodeUnknownSync(GroupId)
const decodeTicketId = Schema.decodeUnknownSync(TicketId)
const placeholderGroupId = decodeGroupId("G-1")
const placeholderTicketId = decodeTicketId("T-1")

const options = DEFAULT_WORK_TYPES.map((workType) => ({
  key: workType.key,
  label: workType.label
}))
const defaultWorkTypesResultAtom = Atom.make(Result.success(options))

const elapsedSeconds = (startedAt: Date) =>
  Math.max(
    0,
    Math.floor(
      (DateTime.toEpochMillis(DateTime.nowUnsafe()) - startedAt.getTime()) /
        1000
    )
  )

function useElapsed(startedAt: Date | null) {
  const [seconds, setSeconds] = useState(() =>
    startedAt ? elapsedSeconds(startedAt) : 0
  )
  useEffect(() => {
    if (!startedAt) return undefined
    const update = () => setSeconds(elapsedSeconds(startedAt))
    return startSecondInterval(update)
  }, [startedAt])
  return startedAt === null ? 0 : seconds
}

function routeContext(pathname: string, orgSlug: string) {
  const prefix = `/orgs/${orgSlug}/projects/`
  if (!pathname.startsWith(prefix)) return null
  const parts = pathname.slice(prefix.length).split("/").filter(Boolean)
  const slug = parts[0]
  if (!slug) return null
  const sprintIndex = parts.indexOf("sprints")
  if (sprintIndex === -1 || !parts[sprintIndex + 1]) {
    const ticketIndex = parts.indexOf("tickets")
    if (ticketIndex === -1 || !parts[ticketIndex + 1]) {
      return { slug, groupId: null, ticketId: null }
    }
    try {
      return {
        slug,
        groupId: null,
        ticketId: decodeTicketId(parts[ticketIndex + 1])
      }
    } catch {
      return { slug, groupId: null, ticketId: null }
    }
  }
  try {
    return {
      slug,
      groupId: decodeGroupId(parts[sprintIndex + 1]),
      ticketId: null
    }
  } catch {
    return { slug, groupId: null, ticketId: null }
  }
}

function defaultSprint(
  sprints: ReadonlyArray<Group>,
  routeGroupId: GroupId | null,
  timer: ActiveTimer | null,
  slug: string
) {
  if (routeGroupId) {
    const routeSprint = sprints.find((s) => s.id === routeGroupId)
    if (routeSprint) return routeSprint
  }
  if (timer?.slug === slug) {
    const runningSprint = sprints.find((s) => s.id === timer.groupId)
    if (runningSprint) return runningSprint
  }
  return (
    pickActiveSprint(sprints) ??
    pickEarliestPlannedSprint(sprints) ??
    sprints.find((s) => s.completedAt === null) ??
    sprints[0] ??
    null
  )
}

function timerLabel(timer: ActiveTimer) {
  return timer.ticketId !== null
    ? `${timer.ticketId} · ${timer.workTypeLabel}`
    : timer.workTypeLabel
}

export function RunningTimerIndicator({
  orgSlug,
  everhourConnected
}: {
  orgSlug: string
  everhourConnected: boolean
}) {
  return everhourConnected ? <ActiveTimerIndicator orgSlug={orgSlug} /> : null
}

function ActiveTimerIndicator({ orgSlug }: { orgSlug: string }) {
  const { pathname } = useLocation()
  const timerReq = activeTimerRequest(orgSlug)
  const activeTimerResult = useAtomValue(activeTimerAtom(timerReq))
  const timer = Result.isSuccess(activeTimerResult)
    ? activeTimerResult.value
    : null
  const context = routeContext(pathname, orgSlug)
  const slug = timer?.slug ?? context?.slug ?? null

  if (Result.isInitial(activeTimerResult)) {
    return <div className="h-7 w-48 animate-pulse rounded-lg bg-accent/60" />
  }
  if (!slug) return null

  return (
    <ProjectTimerIndicator
      orgSlug={orgSlug}
      slug={slug}
      routeGroupId={context?.slug === slug ? context.groupId : null}
      ticketId={context?.slug === slug ? context.ticketId : null}
      timer={timer}
      timerWaiting={activeTimerResult.waiting}
    />
  )
}

type ProjectTimerProps = {
  orgSlug: string
  slug: string
  routeGroupId: GroupId | null
  ticketId: TicketId | null
  timer: ActiveTimer | null
  timerWaiting: boolean
}

function ProjectTimerIndicator(props: ProjectTimerProps) {
  const { orgSlug, slug } = props
  const status = useAtomValue(
    everhourProjectStatusAtom(everhourProjectRequest(orgSlug, slug))
  )
  if (Result.isInitial(status)) {
    return <div className="h-7 w-48 animate-pulse rounded-lg bg-accent/60" />
  }
  if (!Result.isSuccess(status) || status.value.status === "not_connected") {
    return null
  }
  return (
    <ConnectedProjectTimerIndicator key={`${orgSlug}/${slug}`} {...props} />
  )
}

function ConnectedProjectTimerIndicator({
  orgSlug,
  slug,
  routeGroupId,
  ticketId,
  timer,
  timerWaiting
}: ProjectTimerProps) {
  const profileResult = useAtomValue(everhourProfileAtom)
  const sprintsResult = useAtomValue(
    sprintList(sprintListRequest(orgSlug, slug))
  )
  const [open, setOpen] = useState(false)
  const [showLog, setShowLog] = useState(false)
  const [pickedGroupId, setPickedGroupId] = useState<GroupId | null>(null)
  const elapsed = useElapsed(timer ? timer.startedAt : null)
  const connected =
    Result.isSuccess(profileResult) && profileResult.value.connected
  const sprints = useMemo(
    () => (Result.isSuccess(sprintsResult) ? sprintsResult.value : []),
    [sprintsResult]
  )
  const pickedSprint = sprints.find((s) => s.id === pickedGroupId)
  const effectiveSprint =
    pickedSprint ?? defaultSprint(sprints, routeGroupId, timer, slug)
  const effectiveGroupId = effectiveSprint?.id ?? null
  const {
    workType,
    setPickedWorkType,
    availableOptions,
    busy,
    timerError,
    start,
    stop
  } = useTimerActions(
    orgSlug,
    slug,
    ticketId,
    effectiveGroupId,
    timer,
    timerWaiting
  )

  if (Result.isInitial(profileResult)) {
    return <div className="h-7 w-48 animate-pulse rounded-lg bg-accent/60" />
  }
  if (!connected) return null

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setShowLog(false)
      }}
    >
      <TimerTrigger timer={timer} elapsed={elapsed} />
      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-[min(34rem,calc(100vw-2rem))]"
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-body font-semibold">
                {m.time_timer_popover_title()}
              </div>
              <div className="truncate text-caption text-muted-foreground">
                <TimerLabel timer={timer} />
              </div>
            </div>
            {timer ? (
              <div className="text-caption text-muted-foreground tabular-nums">
                {formatClock(elapsed)}
              </div>
            ) : null}
          </div>

          {ticketId !== null ? (
            <div className="rounded-lg bg-muted/60 px-3 py-2 text-caption text-muted-foreground">
              <TicketIdText id={ticketId}>
                {m.time_ticket_context({ id: ticketId })}
              </TicketIdText>
            </div>
          ) : routeGroupId ? null : (
            <label className="flex flex-col gap-1 text-caption text-muted-foreground">
              {m.time_sprint_label()}
              <SprintSelect
                value={effectiveGroupId}
                sprints={sprints}
                disabled={busy || sprints.length === 0}
                onChange={setPickedGroupId}
              />
            </label>
          )}

          {ticketId !== null || effectiveGroupId ? (
            <TimeControls
              value={workType}
              onValueChange={setPickedWorkType}
              options={availableOptions}
              running={matchesSelection(
                timer,
                slug,
                ticketId,
                effectiveGroupId
              )}
              busy={busy}
              error={timerError}
              onStart={start}
              onStop={() => void stop()}
              logOpen={showLog}
              onLogOpenChange={setShowLog}
            >
              <LogTimeForm
                orgSlug={orgSlug}
                slug={slug}
                ticketId={ticketId}
                groupId={ticketId ? undefined : effectiveGroupId}
                options={availableOptions}
                defaultWorkType={workType}
                onDone={() => {
                  setShowLog(false)
                  setOpen(false)
                }}
              />
            </TimeControls>
          ) : (
            <p className="text-caption text-muted-foreground">
              {m.time_no_sprints_hint()}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function SprintSelect({
  value,
  sprints,
  disabled,
  onChange
}: {
  value: GroupId | null
  sprints: ReadonlyArray<Group>
  disabled: boolean
  onChange: (value: GroupId) => void
}) {
  const selectedLabel =
    value === null
      ? null
      : (sprints.find((sprint) => sprint.id === value)?.name ?? null)
  return (
    <Select
      value={value}
      onValueChange={onChange}
      disabled={disabled}
      items={sprints.map((sprint) => ({
        value: sprint.id,
        label: sprint.name
      }))}
    >
      <SelectTrigger
        placeholder={m.time_sprint_label()}
        selectedLabel={selectedLabel}
        aria-label={m.time_sprint_label()}
      />
    </Select>
  )
}

function TimerLabel({ timer }: Readonly<{ timer: ActiveTimer | null }>) {
  const label = timer ? timerLabel(timer) : m.time_timer_idle()
  return timer?.ticketId ? (
    <TicketIdText id={timer.ticketId}>{label}</TicketIdText>
  ) : (
    label
  )
}

function TimerTrigger({
  timer,
  elapsed
}: Readonly<{ timer: ActiveTimer | null; elapsed: number }>) {
  const reduceMotion = useReducedMotion() ?? false
  const trigger = (
    <button
      type="button"
      aria-label={
        timer
          ? m.time_timer_running_on({ label: timerLabel(timer) })
          : m.time_timer_open()
      }
      className="flex max-w-full min-w-0 items-center gap-2 rounded-lg bg-accent/60 px-2 py-1 text-left transition-colors transition-transform duration-100 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring active:scale-97"
    >
      <Timer
        className="size-4 shrink-0 text-muted-foreground"
        strokeWidth={1.75}
      />
      <motion.span
        initial={timerEntryMotion(reduceMotion).initial}
        animate={timerEntryMotion(reduceMotion).animate}
        transition={transitions.fade}
        className="flex min-w-0 items-center gap-2"
      >
        <span className="max-w-40 truncate text-body">
          <TimerLabel timer={timer} />
        </span>
        {timer ? (
          <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
            {formatClock(elapsed)}
          </span>
        ) : null}
      </motion.span>
    </button>
  )
  return <PopoverTrigger render={trigger} />
}

function matchesSelection(
  timer: ActiveTimer | null,
  slug: string,
  ticketId: TicketId | null,
  effectiveGroupId: GroupId | null
) {
  return (
    timer !== null &&
    timer.slug === slug &&
    (ticketId !== null
      ? timer.ticketId === ticketId
      : timer.ticketId === null &&
        effectiveGroupId !== null &&
        timer.groupId === effectiveGroupId)
  )
}

function useTimerActions(
  orgSlug: string,
  slug: string,
  ticketId: TicketId | null,
  effectiveGroupId: GroupId | null,
  timer: ActiveTimer | null,
  timerWaiting: boolean
) {
  const timerReq = activeTimerRequest(orgSlug)
  const ticketReq = ticketTimeRequest(
    orgSlug,
    slug,
    ticketId ?? placeholderTicketId
  )
  const ticketWorkTypesResult = useAtomValue(
    ticketId !== null
      ? workTypesForTicketAtom(ticketReq)
      : defaultWorkTypesResultAtom
  )
  const stop = useAtomSet(stopTimerAtom(timerReq), { mode: "promiseExit" })
  const stopState = useAtomValue(stopTimerAtom(timerReq))
  const [pickedWorkType, setPickedWorkType] = useState<string | null>(null)
  const sprintReq = sprintTimerRequest(
    orgSlug,
    slug,
    effectiveGroupId ?? placeholderGroupId
  )
  const startKey = { timerReq, sprintReq }
  const start = useAtomSet(startSprintTimerAtom(startKey), {
    mode: "promiseExit"
  })
  const startState = useAtomValue(startSprintTimerAtom(startKey))
  const ticketStartKey = { timerReq, ticketReq }
  const startTicket = useAtomSet(startActiveTicketTimerAtom(ticketStartKey), {
    mode: "promiseExit"
  })
  const startTicketState = useAtomValue(
    startActiveTicketTimerAtom(ticketStartKey)
  )
  const ticketOptionsLoading =
    ticketId !== null && Result.isInitial(ticketWorkTypesResult)
  const availableOptions = Result.isSuccess(ticketWorkTypesResult)
    ? ticketWorkTypesResult.value
    : []
  const workType =
    [pickedWorkType, timer?.workTypeKey].find((key) =>
      availableOptions.some((option) => option.key === key)
    ) ??
    availableOptions[0]?.key ??
    options[0].key
  const busy =
    timerWaiting ||
    startState.waiting ||
    startTicketState.waiting ||
    stopState.waiting ||
    ticketOptionsLoading
  const timerError =
    mutationErrorText(ticketId !== null ? startTicketState : startState) ??
    mutationErrorText(stopState)

  return {
    workType,
    setPickedWorkType,
    availableOptions,
    busy,
    timerError,
    stop,
    start: () =>
      ticketId !== null
        ? void startTicket({ workTypeKey: workType })
        : void start({ workTypeKey: workType })
  }
}
