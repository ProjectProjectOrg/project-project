import { RegistryContext, useAtomValue } from "@effect/atom-react"
import { useNavigate } from "@tanstack/react-router"
import { useContext } from "react"

import { fireMutation } from "@/api/viewMutation"
import { useDocsProject } from "@/features/docs/hooks/useDocsProject"
import { useIntegrationCommands } from "@/features/integrations/hooks/useIntegrationCommands"
import { TicketContextChip } from "@/features/tickets/components/command-pages/TicketContextChip"
import { TicketSelectionChips } from "@/features/tickets/components/command-pages/TicketSelectionChips"

import { commandContext, sprintTargetContext } from "../atoms/commandContext"
import {
  backCommandMenu,
  CLOSED_COMMAND_MENU,
  CommandMenuState,
  currentCommandPage,
  pushCommandPage,
  actOnTicket,
  deselectFromCommandMenu,
  type OpenCommandMenu
} from "../lib/commandMenu"
import type { CommandContext, CommandEnv } from "../lib/commands"
import {
  scopeCommands,
  scopeSprint,
  scopeView,
  type CommandScope
} from "../lib/commandScopes"
import { CommandSubpage } from "../pages"
import { commandRegistry } from "../registry"
import { RootCommands } from "./RootCommands"

function useCommandEnv(
  state: OpenCommandMenu,
  onChange: (state: CommandMenuState) => void
) {
  const registry = useContext(RegistryContext)
  const navigate = useNavigate()
  return {
    registry,
    execute: (atom, value) => void fireMutation(registry, atom, value),
    navigate: (to, search) => void navigate({ to, search }),
    copy: (text) => void navigator.clipboard.writeText(text),
    open: (page, from) => onChange(pushCommandPage(state, page, from)),
    actOn: (ticket, from) => onChange(actOnTicket(state, ticket, from)),
    close: () => onChange(CLOSED_COMMAND_MENU)
  } satisfies CommandEnv
}

export function CommandMenuPage({
  orgSlug,
  state,
  scopes,
  onChange,
  prewarm
}: Readonly<{
  orgSlug: string
  state: OpenCommandMenu
  scopes: ReadonlyArray<CommandScope>
  onChange: (state: CommandMenuState) => void
  prewarm: boolean
}>) {
  const { ticket } = state
  const routeSlug = useDocsProject()
  const projectSlug = routeSlug ?? ticket?.slug ?? null
  const context: CommandContext = {
    ...useAtomValue(commandContext({ orgSlug, projectSlug, ticket, prewarm })),
    routeProjectSlug: routeSlug,
    selection: state.selection,
    sprint:
      useAtomValue(sprintTargetContext(state.sprint)) ?? scopeSprint(scopes),
    view: scopeView(scopes)
  }
  const integrations = useIntegrationCommands(context, !prewarm)
  const env = useCommandEnv(state, onChange)
  const props = {
    context,
    chip:
      state.selection.length > 1 ? (
        <TicketSelectionChips
          tickets={state.selection}
          onDeselect={(ticketId) =>
            onChange(deselectFromCommandMenu(state, ticketId))
          }
        />
      ) : ticket === null ? null : (
        <TicketContextChip ticket={ticket} />
      ),
    onBack: () => onChange(backCommandMenu(state)),
    env
  }
  const page = currentCommandPage(state)
  if (page === "root") {
    return (
      <RootCommands
        {...props}
        initialSearch={state.search}
        initialFocus={state.focus}
        prewarm={prewarm}
        commands={[
          ...scopeCommands(scopes),
          ...commandRegistry,
          ...integrations
        ]}
      />
    )
  }
  return <CommandSubpage page={page} {...props} />
}
