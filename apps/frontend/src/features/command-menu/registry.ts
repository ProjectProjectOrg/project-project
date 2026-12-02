import { agentsCommands } from "@/features/agents/commands"
import { docCommands } from "@/features/docs/commands"
import { feedbackCommands } from "@/features/feedback/commands"
import { gitCommands } from "@/features/github/commands"
import { organizationCommands } from "@/features/organizations/commands"
import { profileCommands } from "@/features/profile/commands"
import { projectCommands } from "@/features/projects/commands"
import { sprintCommands } from "@/features/sprints/commands"
import { ticketCommands } from "@/features/tickets/commands"
import { relationCommands } from "@/features/tickets/relationCommands"

import { appCommands } from "./appCommands"
import type { Command } from "./lib/commands"
import { settingsCommands } from "./settingsCommands"

export const commandRegistry: ReadonlyArray<Command> = [
  ...ticketCommands,
  ...relationCommands,
  ...gitCommands,
  ...agentsCommands,
  ...sprintCommands,
  ...projectCommands,
  ...docCommands,
  ...organizationCommands,
  ...settingsCommands,
  ...profileCommands,
  ...feedbackCommands,
  ...appCommands
]
