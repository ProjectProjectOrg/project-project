import { T3CodeMark } from "@pp/ui/icons"

import { Command } from "@/features/command-menu/lib/commands"
import { onLiveTicket } from "@/features/tickets/commands"
import { appHotkeys } from "@/lib/appHotkeys"
import { m } from "@/paraglide/messages"

export const t3codeCommands: ReadonlyArray<Command> = [
  Command.page({
    id: "t3code.start",
    hotkey: appHotkeys["tickets.start-t3code"],
    group: "ticketActions",
    label: m.t3code_start_command,
    icon: T3CodeMark,
    keywords: ["t3", "t3 code", "agent", "start", "thread", "work on"],
    when: (context) =>
      context.t3codeConnected &&
      onLiveTicket(context) &&
      context.selection.length <= 1,
    page: "ticketT3Code"
  })
]
