/**
 * The prompt a member's T3 Code receives when they start a ticket, written as
 * a template with `{{field}}` placeholders.
 *
 * Ticket fields are written by other people, so their values can't act as
 * instructions in T3 Code: `$skill` and `@mention` tokens and a leading
 * `/command` get an invisible word joiner, the way T3 Code's own webhook
 * templates neutralize untrusted values. The member's own one-off
 * instructions are theirs, so they pass through as written.
 */

export const T3CODE_PROMPT_FIELDS = [
  "ticket.id",
  "ticket.title",
  "ticket.url",
  "ticket.type",
  "ticket.status",
  "ticket.description",
  "project.name",
  "branch",
  "instructions"
] as const

export type T3CodePromptField = (typeof T3CODE_PROMPT_FIELDS)[number]

export type T3CodePromptValues = Readonly<Record<T3CodePromptField, string>>

export const T3CODE_PROMPT_MAX_LENGTH = 20_000

// The agent reads the ticket by its ID (the MCP tools' get_ticket, or
// pp tickets get), so the default leaves out the link: a page it can't open
// would only send it to the browser.
export const DEFAULT_T3CODE_PROMPT_TEMPLATE = `Work on {{ticket.id}}: {{ticket.title}}

Before you start, read {{ticket.id}} with its comments and acceptance criteria through the ProjectProject MCP tools, or the pp CLI (pp tickets get {{ticket.id}}). Keep the ticket up to date as you go. Work on the branch {{branch}} and link it to the ticket.

{{instructions}}`

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g

const isField = (name: string): name is T3CodePromptField =>
  T3CODE_PROMPT_FIELDS.some((field) => field === name)

/** The placeholders in `template` that aren't fields, in order, once each. */
export const unknownPromptFields = (template: string) => [
  ...new Set(
    [...template.matchAll(PLACEHOLDER)].flatMap((match) => {
      const name = match[1] ?? ""
      return isField(name) ? [] : [name]
    })
  )
]

const WORD_JOINER = "⁠"
const ACTIVE_TOKEN = /[$@]|(?<=^|\n)\s*\//g

/** Keeps text from invoking skills, mentions or commands in T3 Code. */
export const neutralizePromptValue = (value: string) =>
  value.replace(ACTIVE_TOKEN, (token) => `${token}${WORD_JOINER}`)

/**
 * Fills the template. Every field but `instructions` is neutralized. Blank
 * runs left by empty fields collapse to one empty line.
 */
export const renderT3CodePrompt = (
  template: string,
  values: T3CodePromptValues
) =>
  template
    .replace(PLACEHOLDER, (whole, name: string) => {
      if (!isField(name)) return whole
      const value = values[name]
      return name === "instructions" ? value : neutralizePromptValue(value)
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim()

/**
 * What a ticket fills in. The member writes their own note straight into
 * the prompt when they start a ticket, so `instructions` is empty.
 */
export const ticketPromptValues = (
  ticket: Readonly<{
    id: string
    title: string
    type: string | null
    status: string
    body: string
    branch: string | null
  }>,
  context: Readonly<{ url: string; projectName: string }>
) =>
  ({
    "ticket.id": ticket.id,
    "ticket.title": ticket.title,
    "ticket.url": context.url,
    "ticket.type": ticket.type ?? "",
    "ticket.status": ticket.status,
    "ticket.description": ticket.body,
    "project.name": context.projectName,
    branch: ticket.branch ?? suggestedBranchName(ticket),
    instructions: ""
  }) satisfies T3CodePromptValues

const BRANCH_PREFIX = new Map([
  ["bug", "fix"],
  ["chore", "chore"]
])

/**
 * A branch name with the ticket's id in it, so the GitHub integration links
 * the branch and its pull request to the ticket.
 */
export const suggestedBranchName = (
  ticket: Readonly<{ id: string; title: string; type: string | null }>
) => {
  const prefix = BRANCH_PREFIX.get(ticket.type ?? "") ?? "feat"
  const slug = ticket.title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "")
  return slug === ""
    ? `${prefix}/${ticket.id}`
    : `${prefix}/${ticket.id}-${slug}`
}
