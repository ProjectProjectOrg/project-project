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

export const DEFAULT_T3CODE_PROMPT_TEMPLATE = `Work on {{ticket.id}}: {{ticket.title}}

Before you start, read {{ticket.id}} with its comments and acceptance criteria through the ProjectProject MCP tools, or the pp CLI (pp tickets get {{ticket.id}}). Keep the ticket up to date as you go. Work on the branch {{branch}} and link it to the ticket.

{{instructions}}`

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g

const isField = (name: string): name is T3CodePromptField =>
  T3CODE_PROMPT_FIELDS.some((field) => field === name)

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

export const neutralizePromptValue = (value: string) =>
  value.replace(ACTIVE_TOKEN, (token) => `${token}${WORD_JOINER}`)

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
