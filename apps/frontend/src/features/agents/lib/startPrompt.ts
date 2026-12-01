import type { AgentStart } from "@pp/shared"

const INSTRUCTIONS = /\{\{\s*instructions\s*\}\}/

export const withInstructions = (template: string, note: string) =>
  INSTRUCTIONS.test(template)
    ? template.replace(INSTRUCTIONS, () => note)
    : `${template}\n\n${note}`

export const withStart = (
  starts: ReadonlyArray<AgentStart>,
  start: AgentStart
) => [start, ...starts.filter((each) => each.threadId !== start.threadId)]
