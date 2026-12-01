import { T3CodeMark } from "@pp/ui/icons"

import { Command } from "@/features/command-menu/lib/commands"
import { onLiveTicket } from "@/features/tickets/commands"
import { appHotkeys } from "@/lib/appHotkeys"
import { m } from "@/paraglide/messages"

export const agentsCommands: ReadonlyArray<Command> = [
  Command.page({
    id: "agents.start",
    hotkey: appHotkeys["tickets.start-agent"],
    group: "ticketActions",
    label: m.t3code_start_command,
    icon: T3CodeMark,
    keywords: ["t3", "t3 code", "agent", "start", "thread", "work on"],
    when: (context) =>
      context.t3codeConnected &&
      onLiveTicket(context) &&
      context.selection.length <= 1,
    page: "ticketAgent"
  })
]
