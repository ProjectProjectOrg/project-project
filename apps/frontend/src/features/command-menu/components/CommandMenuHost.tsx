import { RegistryContext, useAtom, useAtomValue } from "@effect/atom-react"
import { CommandMenuDialog } from "@pp/ui/command-menu"
import { Freeze } from "@pp/ui/freeze"
import { useContext, useEffect, useState } from "react"

import { appHotkeys } from "@/lib/appHotkeys"
import { deferredComponent } from "@/lib/deferredComponent"
import { m } from "@/paraglide/messages"

import {
  commandMenuState,
  commandScopes,
  pointedTicket
} from "../atoms/commandMenu"
import {
  CLOSED_COMMAND_MENU,
  CommandMenuState,
  openCommandMenu
} from "../lib/commandMenu"
import { openFromScopes, type CommandScope } from "../lib/commandScopes"
import { CommandHotkeys } from "./CommandHotkeys"

const { Component: CommandMenuPage, preload } = deferredComponent(() =>
  import("./CommandMenuPage").then((module) => module.CommandMenuPage)
)

export function CommandMenuHost({ orgSlug }: Readonly<{ orgSlug: string }>) {
  const registry = useContext(RegistryContext)
  const [state, setState] = useAtom(commandMenuState)
  const scopes = useAtomValue(commandScopes)
  const open = CommandMenuState.$is("open")(state)
  const [shown, setShown] = useState(state)
  if (open && state !== shown) setShown(state)
  const [shownScopes, setShownScopes] = useState(scopes)
  if (open && scopes !== shownScopes) setShownScopes(scopes)
  return (
    <>
      <CommandMenuDialog
        open={open}
        onOpenChange={(open) =>
          setState(
            open
              ? openFromScopes(orgSlug, scopes, registry.get(pointedTicket))
              : CLOSED_COMMAND_MENU
          )
        }
        title={m.chrome_command_menu_title()}
        shortcut={appHotkeys["app.command-menu"]}
        pulseKey={CommandMenuState.$match(state, {
          closed: () => ":0:root",
          open: ({ ticket, selection, pages }) =>
            `${ticket?.ticketId ?? ""}:${selection.length}:${pages.join("/")}`
        })}
      >
        {CommandMenuState.$is("open")(shown) && (
          <Freeze frozen={!open}>
            <CommandMenuPage
              key={`${shown.ticket?.ticketId ?? ""}:${shown.pages.join("/")}`}
              orgSlug={orgSlug}
              state={shown}
              scopes={shownScopes}
              onChange={setState}
              prewarm={false}
            />
          </Freeze>
        )}
      </CommandMenuDialog>
      <CommandHotkeys orgSlug={orgSlug} />
      {!open && <CommandMenuPrewarm orgSlug={orgSlug} scopes={scopes} />}
    </>
  )
}

type PrewarmPhase = "waiting" | "warming" | "done"

const PREWARM_STATE = openCommandMenu(null)

function CommandMenuPrewarm({
  orgSlug,
  scopes
}: Readonly<{ orgSlug: string; scopes: ReadonlyArray<CommandScope> }>) {
  const [phase, setPhase] = useState<PrewarmPhase>("waiting")
  useEffect(() => {
    if (phase === "warming") {
      const frame = requestAnimationFrame(() => setPhase("done"))
      return () => cancelAnimationFrame(frame)
    }
    if (phase !== "waiting") return undefined
    let cancelled = false
    const warm = () =>
      void preload().then(() => {
        if (!cancelled) setPhase("warming")
      })
    if (typeof requestIdleCallback === "undefined") {
      const frame = requestAnimationFrame(warm)
      return () => {
        cancelled = true
        cancelAnimationFrame(frame)
      }
    }
    const idle = requestIdleCallback(warm, { timeout: PREWARM_TIMEOUT_MS })
    return () => {
      cancelled = true
      cancelIdleCallback(idle)
    }
  }, [phase])
  if (phase !== "warming") return null
  return (
    <div
      aria-hidden
      inert
      className="pointer-events-none invisible fixed top-0 -left-[200vw] flex h-110 w-[640px] flex-col overflow-hidden"
    >
      <CommandMenuPage
        orgSlug={orgSlug}
        state={PREWARM_STATE}
        scopes={scopes}
        onChange={ignoreChange}
        prewarm
      />
    </div>
  )
}

const PREWARM_TIMEOUT_MS = 3000

const ignoreChange = () => {}
