import { feedbackCommands } from "@/features/feedback/commands"
import { gitCommands } from "@/features/github/commands"
import { organizationCommands } from "@/features/organizations/commands"
import { profileCommands } from "@/features/profile/commands"
import { projectCommands } from "@/features/projects/commands"
import { sprintCommands } from "@/features/sprints/commands"
import { t3codeCommands } from "@/features/t3code/commands"
import { ticketCommands } from "@/features/tickets/commands"
import { relationCommands } from "@/features/tickets/relationCommands"

import { appCommands } from "./appCommands"
import type { Command } from "./lib/commands"
import { settingsCommands } from "./settingsCommands"

export const commandRegistry: ReadonlyArray<Command> = [
  ...ticketCommands,
  ...relationCommands,
  ...gitCommands,
  ...t3codeCommands,
  ...sprintCommands,
  ...projectCommands,
  ...organizationCommands,
  ...settingsCommands,
  ...profileCommands,
  ...feedbackCommands,
  ...appCommands
]
