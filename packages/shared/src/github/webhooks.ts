import type { ChecksStatus } from "./GitState"

export type GitHubPullRequestWebhookChange = Readonly<{
  installationId: string
  repositoryId: string
  branch: string
  number: number
  title: string
  body: string
  state: "open" | "closed" | "merged"
  draft: boolean
  updatedAt: Date | null
  mergedAt?: Date | null
  baseBranch: string
  stackBaseBranch?: string | null
  defaultBranch: string | null
  landed?: boolean
}>

export type GitHubRepositoryMetadataChange = Readonly<{
  installationId: string
  repoId: string
  owner: string
  name: string
  defaultBranch: string
}>

export type GitHubBranchChange = Readonly<{
  installationId: string
  repositoryId: string
  branch: string
}>

export type GitHubCheckWebhookChange = Readonly<{
  installationId: string
  repositoryId: string
  branch: string
  headSha: string
  checks: ChecksStatus
  updatedAt: Date
}>
