import claude from "@pp/ui/assets/logos/claude.svg"
import { Button } from "@pp/ui/button"
import { Chip } from "@pp/ui/chip"
import { Composer } from "@pp/ui/composer"
import {
  ArrowRightLeft,
  ChevronRight,
  CircleDashed,
  CircleDot,
  Copy,
  Flag,
  Folder,
  FolderGit2,
  GitBranch,
  MoreHorizontal,
  Plus,
  PriorityHigh,
  T3CodeMark,
  UserRound,
  type IconType
} from "@pp/ui/icons"
import { KbdShortcut, type KeyLabels } from "@pp/ui/kbd"
import { transitions } from "@pp/ui/lib/springs"
import { cn } from "@pp/ui/lib/utils"
import { LogoLoader } from "@pp/ui/logo"
import { MemberAvatar } from "@pp/ui/member-avatar"
import {
  menuItemClass,
  menuSeparatorClass,
  menuSurfaceClass,
  popupSurfaceClass
} from "@pp/ui/menu-styles"
import { ModelTrigger } from "@pp/ui/model-trigger"
import { TicketKey } from "@pp/ui/ticket-key"
import { Fragment, type ReactNode } from "react"
import { useCurrentFrame } from "remotion"

import { Fold, Stage, useSettledFrame, type ClipProps } from "../parts/clip"
import { ease, frames, mix, press, progress } from "../parts/motion"

/*
 * Start a ticket in your own T3 Code, 7 seconds, on a ticket's page:
 *
 *   0.5  the ticket's "…" menu opens and "Start an agent…" is picked
 *   1.5  the start page opens in the command menu, waiting for a note
 *   1.9  a note is typed; its $skill turns into a skill
 *   2.9  "Edit full prompt" shows the whole prompt with the ticket's fields
 *        (at rest through the middle frame)
 *   4.7  Start: the menu closes and the ticket's Agents says Starting…,
 *        then lists the new thread
 *
 * The menu, the start page and the Agents property are drawn from the
 * app's own classes and @pp/ui parts so the frame can drive them; copy is
 * the app's. Times are the app's, slowed by SLOW.
 */

export const T3CODE_START_FRAMES = 210

const SLOW = 2
const POP_FRAMES = frames(transitions.pop.duration * SLOW)
const FADE_FRAMES = frames(transitions.fade.duration * SLOW)

const ZOOM = 1.4

// Beats, in frames.
const MENU = 16
const LIT = 30
const PICK = 40
const PAGE = 46
const TYPE = 58
const TYPED = 76
const EXPAND = 86
const START = 140
const STARTING = 150
const STARTED = 178

const NOTE = "Keep it small. $full-send"
const MODEL = "Claude Opus 4.5"

const KEY_LABELS = {
  ctrl: "Ctrl",
  meta: "Win",
  alt: "Alt",
  shift: "Shift",
  enter: "Enter",
  escape: "Esc",
  backspace: "Backspace",
  delete: "Delete",
  tab: "Tab",
  space: "Space"
} satisfies KeyLabels

export function T3CodeStartClip({ theme }: ClipProps) {
  const frame = useCurrentFrame()
  useSettledFrame(frame)
  const enter = ease(frame, 0, 18)
  return (
    <Stage theme={theme}>
      <div
        className="relative"
        style={{
          zoom: ZOOM,
          opacity: enter,
          translate: `0 ${mix(enter, 10, 0)}px`
        }}
      >
        <TicketPane frame={frame} />
        <StartDialog frame={frame} />
      </div>
    </Stage>
  )
}

function TicketPane({ frame }: Readonly<{ frame: number }>) {
  const menuOpen = frame >= MENU && frame < PICK + 4
  return (
    <div className="relative flex h-[400px] w-[800px] flex-col gap-5 rounded-[18px] surface-page p-6 text-left shadow-(--tooltip-edge) [corner-shape:var(--button-corner)]">
      <div className="flex items-center gap-2 text-body text-muted-foreground">
        <Folder className="size-3.5" strokeWidth={1.75} />
        Web app
        <ChevronRight className="size-3.5" strokeWidth={1.75} />
        <TicketKey value="PP-12" />
        <Button
          variant="ghost"
          size="square-7"
          tabIndex={-1}
          className="ml-auto"
          data-popup-open={menuOpen ? "" : undefined}
          style={{ scale: press(frame, MENU - 6) }}
        >
          <MoreHorizontal className="size-4" strokeWidth={1.75} />
        </Button>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_200px] gap-10">
        <div className="flex flex-col gap-3">
          <h1 className="text-title font-semibold">Fix the login redirect</h1>
          <p className="text-body text-muted-foreground">
            After signing in, people land on the dashboard instead of the page
            they came from.
          </p>
        </div>
        <div className="flex flex-col gap-4 text-body">
          <Property label="Status">
            <Value icon={<CircleDashed className="size-3.5" />}>Todo</Value>
          </Property>
          <Property label="Priority">
            <Value
              icon={<PriorityHigh className="size-3.5 text-state-danger" />}
            >
              High
            </Value>
          </Property>
          <Property label="Assignee">
            <Value
              icon={
                <MemberAvatar
                  member={{ id: "orb-ada", name: "Ada Jansen" }}
                  size={16}
                />
              }
            >
              Ada Jansen
            </Value>
          </Property>
          <Property label="Agents">
            <Agents frame={frame} />
          </Property>
        </div>
      </div>
      <TicketMenu frame={frame} />
    </div>
  )
}

// The ticket page's MetaRow: a caption over its controls.
function Property({
  label,
  children
}: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-caption text-muted-foreground">{label}</h3>
      <div className="-ml-2.5 flex min-w-0 flex-col items-start gap-1 [&_[data-slot=button]]:h-7">
        {children}
      </div>
    </section>
  )
}

function Value({
  icon,
  children
}: Readonly<{ icon: ReactNode; children: string }>) {
  return (
    <Button
      variant="ghost"
      size="sm"
      tone="strong"
      tabIndex={-1}
      className="gap-1.5"
    >
      {icon}
      {children}
    </Button>
  )
}

// TicketAgents: "Starting {model}…" while T3 Code takes the start, then
// the thread, with the button to start another.
function Agents({ frame }: Readonly<{ frame: number }>) {
  const starting =
    ease(frame, STARTING, STARTING + POP_FRAMES) *
    (1 - ease(frame, STARTED, STARTED + FADE_FRAMES))
  const started = ease(frame, STARTED, STARTED + POP_FRAMES)
  return (
    <>
      <Fold open={starting}>
        <p
          className="flex h-7 w-full min-w-0 items-center gap-2 px-2.5 text-muted-foreground"
          style={{ opacity: starting }}
        >
          <LogoLoader tone="current" className="size-3.5 shrink-0" />
          <span className="truncate">Starting {MODEL}…</span>
        </p>
      </Fold>
      <Fold open={started} className="w-[210px]">
        <p
          className="flex h-7 w-full min-w-0 items-center gap-2 px-2.5"
          style={{
            opacity: started,
            translate: `0 ${mix(started, 4, 0)}px`
          }}
        >
          <T3CodeMark className="h-2.5 w-auto shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-left">{MODEL}</span>
          <time className="text-caption text-muted-foreground tabular-nums">
            just now
          </time>
        </p>
      </Fold>
      <Button variant="ghost" size="sm" tone="muted" tabIndex={-1}>
        {frame >= STARTING ? "Start another agent…" : "Start an agent…"}
      </Button>
    </>
  )
}

type Row = Readonly<{
  icon: IconType | typeof T3CodeMark
  label: string
  submenu?: boolean
  pick?: boolean
}>

// The single ticket's menu, section by section, as TicketMenu builds it.
const SECTIONS: ReadonlyArray<ReadonlyArray<Row>> = [
  [
    { icon: CircleDot, label: "Status", submenu: true },
    { icon: PriorityHigh, label: "Priority", submenu: true },
    { icon: UserRound, label: "Assignee", submenu: true },
    { icon: ArrowRightLeft, label: "Move to", submenu: true }
  ],
  [
    { icon: Plus, label: "Create related", submenu: true },
    { icon: Flag, label: "Mark as", submenu: true }
  ],
  [{ icon: T3CodeMark, label: "Start an agent…", pick: true }],
  [
    { icon: Copy, label: "Copy", submenu: true },
    { icon: GitBranch, label: "Branch", submenu: true }
  ]
]

// Drawn from the menu's own classes: it grows out of its "…" button, the
// highlight lands on "Start an agent…" and the pick closes it.
function TicketMenu({ frame }: Readonly<{ frame: number }>) {
  const open = ease(frame, MENU, MENU + POP_FRAMES)
  const close = ease(frame, PICK + 4, PICK + 4 + FADE_FRAMES)
  if (open <= 0 || close >= 1) return null
  const lit = ease(frame, LIT, LIT + 4)
  const pressed =
    progress(frame, PICK - 3, PICK) * (1 - progress(frame, PICK, PICK + 4))
  return (
    <div
      className={cn(menuSurfaceClass, "absolute z-10 w-60")}
      style={{
        top: 58,
        right: 18,
        opacity: open * (1 - close),
        scale: mix(open, 0.95, 1) * mix(close, 1, 0.97),
        translate: `0 ${mix(open, -8, 0)}px`,
        transformOrigin: "top right"
      }}
    >
      {SECTIONS.map((section, index) => (
        <Fragment key={section[0]?.label}>
          {index > 0 ? <div className={menuSeparatorClass} /> : null}
          {section.map((row) => {
            const Icon = row.icon
            const picked = row.pick === true
            return (
              <div
                key={row.label}
                className={cn(menuItemClass, "relative isolate")}
                data-highlighted={picked && lit > 0.5 ? "" : undefined}
                style={{ scale: picked ? 1 - pressed * 0.03 : 1 }}
              >
                {picked ? (
                  <span
                    className="absolute inset-0 -z-10 rounded-[inherit] bg-menu-active [corner-shape:inherit]"
                    style={{ opacity: lit }}
                  />
                ) : null}
                <Icon className="size-4" strokeWidth={1.75} />
                {row.label}
                {picked ? (
                  <KbdShortcut
                    keys="Shift+T"
                    keyLabels={KEY_LABELS}
                    size="sm"
                    aria-hidden
                    className="mr-px ml-auto"
                  />
                ) : null}
                {row.submenu ? (
                  <ChevronRight className="ml-auto size-4" strokeWidth={1.75} />
                ) : null}
              </div>
            )
          })}
        </Fragment>
      ))}
    </div>
  )
}

// The command menu's dialog holding TicketT3CodeStartPage: a note first,
// then the full prompt, Start.
function StartDialog({ frame }: Readonly<{ frame: number }>) {
  const open = ease(frame, PAGE, PAGE + POP_FRAMES)
  const close = ease(frame, START + 4, START + 4 + FADE_FRAMES)
  if (open <= 0 || close >= 1) return null
  const shown = open * (1 - close)
  const full = ease(frame, EXPAND, EXPAND + POP_FRAMES)
  const typed = NOTE.slice(
    0,
    Math.round(progress(frame, TYPE, TYPED) * NOTE.length)
  )
  const typing = frame >= TYPE && frame < TYPED + 6
  const caret = typing || Math.floor((frame - PAGE) / 16) % 2 === 0
  return (
    <>
      <div
        className="absolute -inset-[200px] bg-black/15 dark:bg-black/40"
        style={{ opacity: shown }}
      />
      <div
        className={cn(
          popupSurfaceClass,
          "absolute top-6 left-1/2 flex w-[40rem] -translate-x-1/2 flex-col overflow-hidden"
        )}
        style={{
          opacity: shown,
          scale: mix(open, 0.98, 1) * mix(close, 1, 0.98),
          transformOrigin: "top center"
        }}
      >
        <Composer.Header>
          <h2 className="flex w-full min-w-0 items-center justify-between gap-3 text-body font-normal text-muted-foreground">
            <span className="truncate">
              Start an agent on <span className="tabular-nums">PP-12</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-caption">
              in
              <T3CodeMark className="h-2.5 w-auto" />
            </span>
          </h2>
        </Composer.Header>
        <Composer.Body>
          <Fold open={1 - full}>
            <div
              className="relative min-h-24 text-body leading-7 whitespace-pre-wrap"
              style={{ opacity: 1 - full }}
            >
              {typed === "" ? (
                <p className="pointer-events-none absolute inset-x-0 top-0 text-muted-foreground">
                  Anything to add? Type / for a ticket field.
                </p>
              ) : null}
              <Note text={typed} />
              <Caret shown={caret} />
            </div>
          </Fold>
          <Fold open={full}>
            <div
              className="text-body leading-7 whitespace-pre-wrap"
              style={{
                opacity: full,
                translate: `0 ${mix(full, 4, 0)}px`
              }}
            >
              <FullPrompt />
              <Caret shown={caret} />
            </div>
          </Fold>
        </Composer.Body>
        <Composer.Tray>
          <Composer.Fields>
            <Button
              variant="ghost"
              tone="strong"
              size="sm"
              tabIndex={-1}
              className="max-w-56"
            >
              <Folder className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">web-app</span>
            </Button>
            <ModelTrigger
              size="chip"
              tabIndex={-1}
              logo={<img src={claude} alt="" />}
              name={MODEL}
              effort="High"
            />
            <Button variant="ghost" tone="strong" size="sm" tabIndex={-1}>
              <FolderGit2 className="size-3.5 shrink-0" strokeWidth={1.75} />
              New worktree
            </Button>
          </Composer.Fields>
          <Composer.Footer>
            {frame < EXPAND ? (
              <Button
                variant="ghost"
                size="sm"
                tabIndex={-1}
                data-popup-open={frame >= EXPAND - 6 ? "" : undefined}
                style={{ scale: press(frame, EXPAND - 6) }}
              >
                Edit full prompt
              </Button>
            ) : null}
            <Composer.Actions>
              <Button variant="ghost" size="sm" tabIndex={-1}>
                Cancel
              </Button>
              <Button
                size="sm"
                tabIndex={-1}
                style={{ scale: press(frame, START - 6) }}
              >
                Start
              </Button>
            </Composer.Actions>
          </Composer.Footer>
        </Composer.Tray>
      </div>
    </>
  )
}

function Caret({ shown }: Readonly<{ shown: boolean }>) {
  return (
    <span
      aria-hidden
      className="ml-px inline-block h-[1.1em] w-[1.5px] translate-y-[0.2em] bg-foreground"
      style={{ opacity: shown ? 1 : 0 }}
    />
  )
}

// SkillNode's look: a $skill reads as the merged state's badge.
function Skill({ children }: Readonly<{ children: string }>) {
  return (
    <span className="pp-badge rounded-md px-1 py-0.5 [--badge-tone:var(--state-merged)] [box-decoration-break:clone]">
      {children}
    </span>
  )
}

// PromptFieldNode's look: the field's name as a label chip.
function Field({ children }: Readonly<{ children: string }>) {
  return (
    <Chip kind="label" className="mx-0.5">
      {children}
    </Chip>
  )
}

// The note as the editor shows it: a $ followed by a letter is a skill.
function Note({ text }: Readonly<{ text: string }>) {
  const at = text.search(/\$[A-Za-z]/)
  if (at === -1) return text
  return (
    <>
      {text.slice(0, at)}
      <Skill>{text.slice(at)}</Skill>
    </>
  )
}

// The default prompt with the note in place of {{instructions}}.
function FullPrompt() {
  return (
    <>
      Work on <Field>Ticket ID</Field>: <Field>Title</Field>
      {"\n\n"}Before you start, read <Field>Ticket ID</Field> with its comments
      and acceptance criteria through the ProjectProject MCP tools, or the pp
      CLI (pp tickets get <Field>Ticket ID</Field>). Keep the ticket up to date
      as you go. Work on the branch <Field>Branch name</Field> and link it to
      the ticket.
      {"\n\n"}
      <Note text={NOTE} />
    </>
  )
}
