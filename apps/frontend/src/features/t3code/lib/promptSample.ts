import { suggestedBranchName, type T3CodePromptValues } from "@pp/shared"

import { m } from "@/paraglide/messages"

/** An example ticket for previews: what each field fills in. */
export const samplePromptValues = () => {
  const title = m.t3code_prompt_sample_title()
  return {
    "ticket.id": "PP-12",
    "ticket.title": title,
    "ticket.url": `${window.location.origin}/t/PP-12`,
    "ticket.type": "bug",
    "ticket.status": "todo",
    "ticket.description": m.t3code_prompt_sample_description(),
    "project.name": m.t3code_prompt_sample_project(),
    branch: suggestedBranchName({ id: "PP-12", title, type: "bug" }),
    instructions: m.t3code_prompt_sample_instructions()
  } satisfies T3CodePromptValues
}
