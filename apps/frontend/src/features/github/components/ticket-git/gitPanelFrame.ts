import type { GithubConnection, TicketDetail } from "@pp/shared"

export type GitPanelFrame = Readonly<{
  ticket: TicketDetail
  github: GithubConnection
  canWrite: boolean
  repoSlug: string
  pulse: string | false
}>
