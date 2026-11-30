import type { T3CodePromptField } from "@pp/shared"

import { m } from "@/paraglide/messages"

/** What each template field is called in the editor, and what it holds. */
export const PROMPT_FIELD_TEXT = {
  "ticket.id": [m.t3code_field_ticket_id, m.t3code_field_ticket_id_hint],
  "ticket.title": [
    m.t3code_field_ticket_title,
    m.t3code_field_ticket_title_hint
  ],
  "ticket.url": [m.t3code_field_ticket_url, m.t3code_field_ticket_url_hint],
  "ticket.type": [m.t3code_field_ticket_type, m.t3code_field_ticket_type_hint],
  "ticket.status": [
    m.t3code_field_ticket_status,
    m.t3code_field_ticket_status_hint
  ],
  "ticket.description": [
    m.t3code_field_ticket_description,
    m.t3code_field_ticket_description_hint
  ],
  "project.name": [
    m.t3code_field_project_name,
    m.t3code_field_project_name_hint
  ],
  branch: [m.t3code_field_branch, m.t3code_field_branch_hint],
  instructions: [m.t3code_field_instructions, m.t3code_field_instructions_hint]
} satisfies Record<T3CodePromptField, readonly [() => string, () => string]>

export const promptFieldLabel = (field: T3CodePromptField) =>
  PROMPT_FIELD_TEXT[field][0]()

export const promptFieldHint = (field: T3CodePromptField) =>
  PROMPT_FIELD_TEXT[field][1]()
