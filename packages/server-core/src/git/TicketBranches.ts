import {
  type AttachBranchInput,
  BranchNotFound,
  type CreateBranchInput,
  type GitHubError,
  type GitHubScopeInsufficient,
  type GitHubTokenExpired,
  type OpenPrInput,
  ProjectScope,
  type RateLimited,
  type RepoGone,
  TicketBranchEntry,
  ActivityActor,
  type BranchExists,
  type BranchProtected,
  type OpenPrResult,
  type TicketDetail,
  BranchLinkConflict,
  GitHubConnectionConflict
} from "@pp/shared"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

import * as GitHub from "../github/GitHub"
import * as ProjectGithub from "../github/ProjectGithub"
import * as TicketDocs from "../tickets/TicketDocs"
import * as TicketDocumentLock from "../tickets/ticketDocumentLock"
import { type TicketReadError } from "../tickets/ticketPresentation"
import * as TicketView from "../tickets/TicketView"
import * as GitTicketSchedule from "./GitTicketSchedule"
import { stackLayerFor, ticketBranches } from "./stack"
import { stackPullRequest } from "./statePlanner"
import { SYNC_PRIORITY } from "./syncSchedule"
import * as TicketBranchIndex from "./TicketBranchIndex"
import * as TicketGitIO from "./TicketGitIO"

type GitHubFailure =
  | GitHubTokenExpired
  | GitHubScopeInsufficient
  | RepoGone
  | RateLimited
  | GitHubError

const withoutIgnored = (
  ticket: Pick<TicketDocs.TicketDocument, "ignoredBranches">,
  branch: string
) => (ticket.ignoredBranches ?? []).filter((ignored) => ignored !== branch)

export class TicketBranches extends Context.Service<
  TicketBranches,
  Readonly<{
    createBranch: (
      id: string,
      input: CreateBranchInput
    ) => Effect.Effect<
      TicketDetail,
      | TicketReadError
      | BranchLinkConflict
      | GitHubConnectionConflict
      | BranchExists
      | BranchProtected
      | GitHubFailure,
      ProjectScope | ActivityActor
    >
    attachBranch: (
      id: string,
      input: AttachBranchInput
    ) => Effect.Effect<
      TicketDetail,
      | TicketReadError
      | BranchLinkConflict
      | GitHubConnectionConflict
      | BranchNotFound
      | GitHubFailure,
      ProjectScope | ActivityActor
    >
    openPr: (
      id: string,
      input: OpenPrInput
    ) => Effect.Effect<
      OpenPrResult,
      | TicketReadError
      | BranchLinkConflict
      | GitHubConnectionConflict
      | BranchProtected
      | GitHubFailure,
      ProjectScope | ActivityActor
    >
    clearBranch: (
      id: string
    ) => Effect.Effect<
      TicketDetail,
      TicketReadError,
      ProjectScope | ActivityActor
    >
    stackBranch: (
      id: string,
      input: AttachBranchInput
    ) => Effect.Effect<
      TicketDetail,
      | TicketReadError
      | BranchLinkConflict
      | GitHubConnectionConflict
      | BranchNotFound
      | GitHubFailure,
      ProjectScope | ActivityActor
    >
    unstackBranch: (
      id: string,
      input: AttachBranchInput
    ) => Effect.Effect<
      TicketDetail,
      TicketReadError | BranchLinkConflict | GitHubConnectionConflict,
      ProjectScope | ActivityActor
    >
  }>
>()("@pp/server-core/git/TicketBranches") {}

const make = Effect.gen(function* () {
  const { withTicketDocumentLock, withRepositoryBranchLock } =
    yield* TicketDocumentLock.TicketDocumentLock
  const projectGithubLinks = yield* ProjectGithub.ProjectGithub
  const ticketBranchIndex = yield* TicketBranchIndex.TicketBranchIndex
  const github = yield* GitHub.GitHub
  const { gitView, detailOf, readTicket } = yield* TicketView.TicketView
  const { write: writeGitFields, readsFor } = yield* TicketGitIO.TicketGitIO
  const ticketSchedule = yield* GitTicketSchedule.GitTicketSchedule

  const repositoryFor = Effect.fn("TicketBranches.repositoryFor")(function* (
    ticket: Pick<TicketDocs.TicketDocument, "repo" | "branch">,
    requested?: string
  ) {
    const integrations = yield* projectGithubLinks.integrations()
    const current =
      ticket.branch === null
        ? null
        : ProjectGithub.integrationForRepo(integrations, ticket.repo)
    const repository =
      requested === undefined
        ? ticket.branch === null
          ? ProjectGithub.integrationForRepo(integrations, null)
          : current
        : ProjectGithub.integrationForRepo(integrations, requested)
    if (!repository) {
      return yield* new GitHubConnectionConflict({ kind: "no_connection" })
    }
    return { repository, moved: current?.repoId !== repository.repoId }
  })

  const ticketRepository = Effect.fn("TicketBranches.ticketRepository")(
    function* (ticket: Pick<TicketDocs.TicketDocument, "repo">) {
      const repository = ProjectGithub.integrationForRepo(
        yield* projectGithubLinks.integrations(),
        ticket.repo
      )
      if (!repository) {
        return yield* new GitHubConnectionConflict({ kind: "no_connection" })
      }
      return repository
    }
  )

  const createBranch = Effect.fn("TicketBranches.createBranch")(function* (
    id: string,
    input: CreateBranchInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug, userId } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const ticket = yield* readTicket(scope, id)
        const { repository: projectGithub, moved } = yield* repositoryFor(
          ticket,
          input.repoId
        )
        const baseBranch = input.baseBranch ?? projectGithub.defaultBaseBranch

        yield* github.createBranchAsUser(
          projectGithub.repoOwner,
          projectGithub.repoName,
          input.name,
          baseBranch,
          userId
        )

        const next = yield* withRepositoryBranchLock(
          projectGithub.repoId,
          writeGitFields(scope, ticket, {
            repo: projectGithub.repoId,
            branch: input.name,
            branchAutoLinkDisabled: false,
            pr: null,
            prState: null,
            prDraft: false,
            lastTransitionedPr: null,
            stack: moved ? [] : ticket.stack,
            ignoredBranches: withoutIgnored(ticket, input.name)
          })
        )
        return yield* detailOf(next, yield* gitView)
      })
    )
  })

  const attachBranch = Effect.fn("TicketBranches.attachBranch")(function* (
    id: string,
    input: AttachBranchInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const ticket = yield* readTicket(scope, id)
        const { repository: projectGithub, moved } = yield* repositoryFor(
          ticket,
          input.repoId
        )
        if (
          !moved &&
          (ticket.stack ?? []).some((layer) => layer.branch === input.name)
        ) {
          return yield* new BranchLinkConflict({ kind: "already_on_ticket" })
        }

        const reads = yield* readsFor(projectGithub, scope.userId)
        const exists = yield* reads.branchExists(input.name)
        if (!exists) {
          return yield* new BranchNotFound({ name: input.name })
        }

        const next = yield* withRepositoryBranchLock(
          projectGithub.repoId,
          Effect.gen(function* () {
            if (
              (moved || ticket.branch !== input.name) &&
              (yield* ticketBranchIndex.isRepositoryBranchAttached(
                projectGithub.repoId,
                input.name,
                true
              ))
            ) {
              return yield* new BranchLinkConflict({ kind: "on_other_ticket" })
            }
            return yield* writeGitFields(scope, ticket, {
              repo: projectGithub.repoId,
              branch: input.name,
              branchAutoLinkDisabled: false,
              pr: null,
              prState: null,
              prDraft: false,
              lastTransitionedPr: null,
              prBase: undefined,
              stack: moved ? [] : ticket.stack,
              ignoredBranches: withoutIgnored(ticket, input.name)
            })
          })
        )
        return yield* detailOf(next, yield* gitView)
      })
    )
  })

  const openPr = Effect.fn("TicketBranches.openPr")(function* (
    id: string,
    input: OpenPrInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug, userId } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const ticket = yield* readTicket(scope, id)
        const projectGithub = yield* ticketRepository(ticket)
        if (!ticket.branch) {
          return yield* new BranchLinkConflict({ kind: "no_branch" })
        }

        const base = projectGithub.defaultBaseBranch
        const result = yield* github.openPullRequestAsUser(
          projectGithub.repoOwner,
          projectGithub.repoName,
          {
            head: ticket.branch,
            base,
            title: input.title ?? ticket.title,
            body:
              input.body ??
              `Resolves ticket ${ticket.id}: ${ticket.title}\n\n` +
                `_Tracked in ProjectProject._`,
            draft: input.draft ?? false
          },
          userId
        )

        yield* writeGitFields(scope, ticket, {
          pr: result.number,
          prState: "open",
          prDraft: input.draft ?? false,
          prBase: base,
          lastTransitionedPr: null
        })
        return result
      })
    )
  })

  const clearBranch = Effect.fn("TicketBranches.clearBranch")(function* (
    id: string
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const ticket = yield* readTicket(scope, id)
        const removed = [
          ...(ticket.branch === null ? [] : [ticket.branch]),
          ...(ticket.stack ?? []).map((layer) => layer.branch)
        ]
        const next = yield* writeGitFields(scope, ticket, {
          repo: undefined,
          branch: null,
          branchAutoLinkDisabled: true,
          pr: null,
          prState: null,
          prDraft: false,
          lastTransitionedPr: null,
          stack: [],
          ignoredBranches: [
            ...new Set([...(ticket.ignoredBranches ?? []), ...removed])
          ]
        })
        return yield* detailOf(next, yield* gitView)
      })
    )
  })

  const stackBranch = Effect.fn("TicketBranches.stackBranch")(function* (
    id: string,
    input: AttachBranchInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const ticket = yield* readTicket(scope, id)
        const projectGithub = yield* ticketRepository(ticket)
        if (!ticket.branch) {
          return yield* new BranchLinkConflict({ kind: "no_branch" })
        }
        if (ticketBranches(ticket).has(input.name)) {
          return yield* new BranchLinkConflict({ kind: "already_on_ticket" })
        }
        const reads = yield* readsFor(projectGithub, scope.userId)
        const exists = yield* reads.branchExists(input.name)
        if (!exists) {
          return yield* new BranchNotFound({ name: input.name })
        }
        const snapshot = yield* reads.fetch([input.name])
        const pr = snapshot.prByBranch.get(input.name)
        const layer: TicketBranchEntry =
          pr === undefined
            ? { branch: input.name }
            : stackLayerFor(
                stackPullRequest(input.name, pr, {
                  ...snapshot,
                  defaultBranch: projectGithub.defaultBaseBranch
                })
              )
        const next = yield* withRepositoryBranchLock(
          projectGithub.repoId,
          Effect.gen(function* () {
            if (
              yield* ticketBranchIndex.isRepositoryBranchAttached(
                projectGithub.repoId,
                input.name
              )
            ) {
              return yield* new BranchLinkConflict({ kind: "on_other_ticket" })
            }
            return yield* writeGitFields(scope, ticket, {
              stack: [...(ticket.stack ?? []), layer],
              ignoredBranches: withoutIgnored(ticket, input.name)
            })
          })
        )
        return yield* detailOf(next, yield* gitView)
      })
    )
  })

  const unstackBranch = Effect.fn("TicketBranches.unstackBranch")(function* (
    id: string,
    input: AttachBranchInput
  ) {
    const scope = yield* ProjectScope
    const { orgSlug, slug } = scope
    return yield* withTicketDocumentLock(
      orgSlug,
      slug,
      id,
      Effect.gen(function* () {
        const ticket = yield* readTicket(scope, id)
        const stack = ticket.stack ?? []
        if (!stack.some((layer) => layer.branch === input.name)) {
          return yield* new BranchLinkConflict({ kind: "not_stacked" })
        }
        const next = yield* writeGitFields(scope, ticket, {
          stack: stack.filter((layer) => layer.branch !== input.name),
          ignoredBranches: [...(ticket.ignoredBranches ?? []), input.name]
        })
        return yield* detailOf(next, yield* gitView)
      })
    )
  })

  const markingDue =
    (id: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.tap(effect, () =>
        Effect.flatMap(ProjectScope, (scope) =>
          ticketSchedule.markDue(scope.projectId, [id], SYNC_PRIORITY.user)
        )
      )

  return TicketBranches.of({
    createBranch: (id, input) => markingDue(id)(createBranch(id, input)),
    attachBranch: (id, input) => markingDue(id)(attachBranch(id, input)),
    openPr: (id, input) => markingDue(id)(openPr(id, input)),
    clearBranch,
    stackBranch: (id, input) => markingDue(id)(stackBranch(id, input)),
    unstackBranch
  })
})

export const layer = Layer.effect(TicketBranches, make)
