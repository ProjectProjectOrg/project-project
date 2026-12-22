import { Db } from "@pp/db"
import {
  organizationGithubIntegration,
  organizationIntegration,
  projectGithubRepository,
  projectIntegrationLink
} from "@pp/db/schema"
import type {
  ChecksStatus,
  GitHubBranchChange,
  GitHubCheckWebhookChange,
  GitHubError,
  GitHubPullRequestWebhookChange,
  GitHubRepositoryMetadataChange
} from "@pp/shared"
import { and, eq, inArray } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as SqlClient from "effect/sql/SqlClient"

import { GitHubHost } from "./Host"
import * as ProjectStateCache from "./projectStateCache"

export type GitHubWebhookHandleError = GitHubError

export type GitHubWebhookDelivery = Readonly<{
  event: string
  deliveryId: string | null
  body: string
}>

export type GitHubWebhookMutationSink = Readonly<{
  webhookReceived: (installationId: string) => Effect.Effect<void>
  installationDeleted: (
    installationId: string,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
  installationSuspended: (
    installationId: string,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
  installationUnsuspended: (
    installationId: string,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
  repositoriesRemoved: (
    installationId: string,
    repoIds: ReadonlyArray<string>,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
  repositoryRenamed: (
    change: GitHubRepositoryMetadataChange,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
  repositoryTransferred: (
    change: GitHubRepositoryMetadataChange,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
  repositoryArchived: (
    installationId: string,
    repoId: string,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
  repositoryUnarchived: (
    installationId: string,
    repoId: string,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
  repositoryDeleted: (
    installationId: string,
    repoId: string,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
  pullRequestChanged: (
    change: GitHubPullRequestWebhookChange,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
  branchDeleted: (
    change: GitHubBranchChange,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
  branchCreated: (
    change: GitHubBranchChange,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
  checkStateChanged: (
    change: GitHubCheckWebhookChange,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
}>

export class GitHubWebhooks extends Context.Service<
  GitHubWebhooks,
  Readonly<{
    handle: (
      delivery: GitHubWebhookDelivery
    ) => Effect.Effect<void, GitHubWebhookHandleError>
  }>
>()("@pp/integration-github/GitHubWebhooks") {}

const decodeUnknownJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown)
)

const GitHubId = Schema.Union([Schema.Number, Schema.String])

const InstallationPayload = Schema.Struct({
  action: Schema.String,
  installation: Schema.Struct({
    id: GitHubId
  })
})

const decodeUnknownInstallationPayloadExit =
  Schema.decodeUnknownExit(InstallationPayload)

const InstallationRepositoriesPayload = Schema.Struct({
  action: Schema.String,
  installation: Schema.Struct({
    id: GitHubId
  }),
  repositories_removed: Schema.Array(
    Schema.Struct({
      id: GitHubId
    })
  )
})

const decodeUnknownInstallationRepositoriesPayloadExit =
  Schema.decodeUnknownExit(InstallationRepositoriesPayload)

const PullRequestPayload = Schema.Struct({
  action: Schema.String,
  installation: Schema.Struct({
    id: GitHubId
  }),
  repository: Schema.Struct({
    id: GitHubId,
    default_branch: Schema.optional(Schema.String)
  }),
  number: Schema.Number,
  pull_request: Schema.Struct({
    title: Schema.optional(Schema.String),
    body: Schema.optional(Schema.NullOr(Schema.String)),
    state: Schema.optional(Schema.Literals(["open", "closed"])),
    merged: Schema.Boolean,
    draft: Schema.optional(Schema.Boolean),
    updated_at: Schema.optional(Schema.DateFromString),
    merged_at: Schema.optional(Schema.NullOr(Schema.DateFromString)),
    head: Schema.Struct({
      ref: Schema.String,
      repo: Schema.Struct({
        id: GitHubId
      })
    }),
    base: Schema.Struct({
      ref: Schema.String
    }),
    stack: Schema.optional(
      Schema.NullOr(
        Schema.Struct({ base: Schema.Struct({ ref: Schema.String }) })
      )
    )
  })
})

const decodeUnknownPullRequestPayloadExit =
  Schema.decodeUnknownExit(PullRequestPayload)

const DeletePayload = Schema.Struct({
  ref: Schema.String,
  ref_type: Schema.String,
  installation: Schema.Struct({
    id: GitHubId
  }),
  repository: Schema.Struct({
    id: GitHubId,
    default_branch: Schema.optional(Schema.String)
  })
})

const decodeUnknownDeletePayloadExit = Schema.decodeUnknownExit(DeletePayload)

const RepositoryPayload = Schema.Struct({
  action: Schema.String,
  installation: Schema.Struct({
    id: GitHubId
  }),
  repository: Schema.Struct({
    id: GitHubId,
    name: Schema.optional(Schema.String),
    owner: Schema.optional(
      Schema.Struct({
        login: Schema.String
      })
    ),
    default_branch: Schema.optional(Schema.String)
  })
})

const decodeUnknownRepositoryPayloadExit =
  Schema.decodeUnknownExit(RepositoryPayload)

const CheckSuitePayload = Schema.Struct({
  installation: Schema.Struct({
    id: GitHubId
  }),
  repository: Schema.Struct({
    id: GitHubId
  }),
  check_suite: Schema.Struct({
    head_branch: Schema.NullOr(Schema.String),
    head_sha: Schema.String,
    status: Schema.String,
    conclusion: Schema.NullOr(Schema.String),
    updated_at: Schema.DateFromString
  })
})

const decodeUnknownCheckSuitePayloadExit =
  Schema.decodeUnknownExit(CheckSuitePayload)

const StatusPayload = Schema.Struct({
  installation: Schema.Struct({
    id: GitHubId
  }),
  repository: Schema.Struct({
    id: GitHubId
  }),
  sha: Schema.String,
  state: Schema.String,
  updated_at: Schema.DateFromString,
  branches: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      commit: Schema.Struct({
        sha: Schema.String
      })
    })
  )
})

const decodeUnknownStatusPayloadExit = Schema.decodeUnknownExit(StatusPayload)

const idToString = (id: typeof GitHubId.Type) => String(id)

const decodeDeliveryInstallation = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ installation: Schema.Struct({ id: GitHubId }) })
  )
)

const recordDelivery = (
  sink: GitHubWebhookMutationSink,
  delivery: GitHubWebhookDelivery
) =>
  Option.match(decodeDeliveryInstallation(delivery.body), {
    onNone: () => Effect.void,
    onSome: (payload) =>
      sink.webhookReceived(idToString(payload.installation.id))
  })

const checkSuiteChecks = (status: string, conclusion: string | null) => {
  if (status !== "completed") return "pending" satisfies ChecksStatus
  if (conclusion === "success") return "passing" satisfies ChecksStatus
  if (
    conclusion === "failure" ||
    conclusion === "timed_out" ||
    conclusion === "startup_failure"
  ) {
    return "failing" satisfies ChecksStatus
  }
  return "neutral" satisfies ChecksStatus
}

const statusChecks = (state: string) => {
  if (state === "pending") return "pending" satisfies ChecksStatus
  if (state === "success") return "passing" satisfies ChecksStatus
  if (state === "failure" || state === "error")
    return "failing" satisfies ChecksStatus
  return null
}

const repositoryMetadata = (
  repository: typeof RepositoryPayload.Type.repository
) => {
  if (
    repository.name === undefined ||
    repository.owner === undefined ||
    repository.default_branch === undefined
  ) {
    return null
  }
  return {
    owner: repository.owner.login,
    name: repository.name,
    defaultBranch: repository.default_branch
  }
}

const parseJson = (body: string) => decodeUnknownJson(body)

const logIgnored = (
  message: string,
  delivery: GitHubWebhookDelivery,
  extra: Record<string, unknown> = {}
) =>
  Effect.logDebug(message).pipe(
    Effect.annotateLogs({
      module: "GitHubWebhooks",
      event: delivery.event,
      deliveryId: delivery.deliveryId,
      ...extra
    })
  )

const logMalformed = (
  delivery: GitHubWebhookDelivery,
  reason: string,
  extra: Record<string, unknown> = {}
) =>
  Effect.logWarning("github webhook payload ignored").pipe(
    Effect.annotateLogs({
      module: "GitHubWebhooks",
      event: delivery.event,
      deliveryId: delivery.deliveryId,
      reason,
      ...extra
    })
  )

const decodePayload = <A>(
  decode: ReturnType<typeof Schema.decodeUnknownExit<Schema.Decoder<A>>>,
  delivery: GitHubWebhookDelivery
) =>
  Effect.gen(function* () {
    const json = yield* parseJson(delivery.body).pipe(Effect.result)
    if (Result.isFailure(json)) {
      yield* logMalformed(delivery, "invalid_json")
      return null
    }
    const decoded = decode(json.success)
    if (Exit.isFailure(decoded)) {
      yield* logMalformed(delivery, "invalid_payload")
      return null
    }
    return decoded.value
  })

const handleInstallation = (
  sink: GitHubWebhookMutationSink,
  delivery: GitHubWebhookDelivery
) =>
  Effect.gen(function* () {
    const payload = yield* decodePayload(
      decodeUnknownInstallationPayloadExit,
      delivery
    )
    if (!payload) return
    const installationId = idToString(payload.installation.id)
    if (payload.action === "deleted") {
      yield* sink.installationDeleted(installationId, delivery.deliveryId)
      return
    }
    if (payload.action === "suspend") {
      yield* sink.installationSuspended(installationId, delivery.deliveryId)
      return
    }
    if (payload.action === "unsuspend") {
      yield* sink.installationUnsuspended(installationId, delivery.deliveryId)
      return
    }
    yield* logIgnored("github webhook action ignored", delivery, {
      action: payload.action,
      installationId
    })
  })

const handleInstallationRepositories = (
  sink: GitHubWebhookMutationSink,
  delivery: GitHubWebhookDelivery
) =>
  Effect.gen(function* () {
    const payload = yield* decodePayload(
      decodeUnknownInstallationRepositoriesPayloadExit,
      delivery
    )
    if (!payload) return
    const installationId = idToString(payload.installation.id)
    if (payload.action !== "removed") {
      yield* logIgnored("github webhook action ignored", delivery, {
        action: payload.action,
        installationId
      })
      return
    }
    const repoIds = payload.repositories_removed.map((repo) =>
      idToString(repo.id)
    )
    yield* sink.repositoriesRemoved(
      installationId,
      repoIds,
      delivery.deliveryId
    )
  })

const PULL_REQUEST_ACTIONS = [
  "opened",
  "reopened",
  "synchronize",
  "closed",
  "converted_to_draft",
  "ready_for_review",
  "edited"
] as const

const pullRequestAction = (action: string) =>
  PULL_REQUEST_ACTIONS.find((handled) => handled === action) ?? null

const handlePullRequest = (
  sink: GitHubWebhookMutationSink,
  delivery: GitHubWebhookDelivery
) =>
  Effect.gen(function* () {
    const payload = yield* decodePayload(
      decodeUnknownPullRequestPayloadExit,
      delivery
    )
    if (!payload) return
    const action = pullRequestAction(payload.action)
    const installationId = idToString(payload.installation.id)
    const repositoryId = idToString(payload.repository.id)
    if (!action) {
      yield* logIgnored("github webhook action ignored", delivery, {
        action: payload.action,
        installationId,
        repositoryId
      })
      return
    }
    const headRepoId = idToString(payload.pull_request.head.repo.id)
    if (headRepoId !== repositoryId) {
      yield* logIgnored("github pull_request from fork ignored", delivery, {
        action,
        installationId,
        repositoryId,
        headRepoId
      })
      return
    }
    yield* sink.pullRequestChanged(
      {
        installationId,
        repositoryId,
        branch: payload.pull_request.head.ref,
        number: payload.number,
        title: payload.pull_request.title ?? "",
        body: payload.pull_request.body ?? "",
        state:
          action === "closed" || payload.pull_request.state === "closed"
            ? payload.pull_request.merged
              ? "merged"
              : "closed"
            : "open",
        draft: payload.pull_request.draft ?? false,
        updatedAt: payload.pull_request.updated_at ?? null,
        mergedAt: payload.pull_request.merged_at ?? null,
        baseBranch: payload.pull_request.base.ref,
        stackBaseBranch: payload.pull_request.stack?.base.ref ?? null,
        defaultBranch: payload.repository.default_branch ?? null
      },
      delivery.deliveryId
    )
  })

const handleBranchRef = (
  delivery: GitHubWebhookDelivery,
  notify: (
    change: GitHubBranchChange,
    deliveryId: string | null
  ) => Effect.Effect<void, GitHubWebhookHandleError>
) =>
  Effect.gen(function* () {
    const payload = yield* decodePayload(
      decodeUnknownDeletePayloadExit,
      delivery
    )
    if (!payload) return
    const installationId = idToString(payload.installation.id)
    const repositoryId = idToString(payload.repository.id)
    if (payload.ref_type !== "branch") {
      yield* logIgnored(`github ${delivery.event} ref_type ignored`, delivery, {
        refType: payload.ref_type,
        installationId,
        repositoryId
      })
      return
    }
    if (
      payload.repository.default_branch !== undefined &&
      payload.ref === payload.repository.default_branch
    ) {
      yield* logIgnored(
        `github ${delivery.event} default branch ignored`,
        delivery,
        {
          branch: payload.ref,
          installationId,
          repositoryId
        }
      )
      return
    }
    yield* notify(
      { installationId, repositoryId, branch: payload.ref },
      delivery.deliveryId
    )
  })

const handleCheckSuite = (
  sink: GitHubWebhookMutationSink,
  delivery: GitHubWebhookDelivery
) =>
  Effect.gen(function* () {
    const payload = yield* decodePayload(
      decodeUnknownCheckSuitePayloadExit,
      delivery
    )
    if (!payload) return
    const installationId = idToString(payload.installation.id)
    const repositoryId = idToString(payload.repository.id)
    const branch = payload.check_suite.head_branch
    if (!branch) {
      yield* logIgnored(
        "github check_suite without head branch ignored",
        delivery,
        {
          installationId,
          repositoryId
        }
      )
      return
    }
    yield* sink.checkStateChanged(
      {
        installationId,
        repositoryId,
        branch,
        headSha: payload.check_suite.head_sha,
        checks: checkSuiteChecks(
          payload.check_suite.status,
          payload.check_suite.conclusion
        ),
        updatedAt: payload.check_suite.updated_at
      },
      delivery.deliveryId
    )
  })

const handleStatus = (
  sink: GitHubWebhookMutationSink,
  delivery: GitHubWebhookDelivery
) =>
  Effect.gen(function* () {
    const payload = yield* decodePayload(
      decodeUnknownStatusPayloadExit,
      delivery
    )
    if (!payload) return
    const installationId = idToString(payload.installation.id)
    const repositoryId = idToString(payload.repository.id)
    const checks = statusChecks(payload.state)
    if (!checks) {
      yield* logIgnored("github status state ignored", delivery, {
        state: payload.state,
        installationId,
        repositoryId
      })
      return
    }
    const branches = payload.branches.filter(
      (entry) => entry.commit.sha === payload.sha
    )
    if (branches.length === 0) {
      yield* logIgnored(
        "github status without matching branch ignored",
        delivery,
        {
          installationId,
          repositoryId,
          sha: payload.sha
        }
      )
      return
    }
    yield* Effect.forEach(
      branches,
      (entry) =>
        sink.checkStateChanged(
          {
            installationId,
            repositoryId,
            branch: entry.name,
            headSha: payload.sha,
            checks,
            updatedAt: payload.updated_at
          },
          delivery.deliveryId
        ),
      { concurrency: 1 }
    )
  })

const handleRepository = (
  sink: GitHubWebhookMutationSink,
  delivery: GitHubWebhookDelivery
) =>
  Effect.gen(function* () {
    const payload = yield* decodePayload(
      decodeUnknownRepositoryPayloadExit,
      delivery
    )
    if (!payload) return
    const installationId = idToString(payload.installation.id)
    const repoId = idToString(payload.repository.id)
    if (payload.action === "archived") {
      yield* sink.repositoryArchived(
        installationId,
        repoId,
        delivery.deliveryId
      )
      return
    }
    if (payload.action === "unarchived") {
      yield* sink.repositoryUnarchived(
        installationId,
        repoId,
        delivery.deliveryId
      )
      return
    }
    if (payload.action === "deleted") {
      yield* sink.repositoryDeleted(installationId, repoId, delivery.deliveryId)
      return
    }
    if (payload.action === "renamed" || payload.action === "transferred") {
      const metadata = repositoryMetadata(payload.repository)
      if (!metadata) {
        yield* logMalformed(delivery, "invalid_payload", {
          action: payload.action,
          installationId,
          repoId
        })
        return
      }
      const change = { installationId, repoId, ...metadata }
      yield* payload.action === "renamed"
        ? sink.repositoryRenamed(change, delivery.deliveryId)
        : sink.repositoryTransferred(change, delivery.deliveryId)
      return
    }
    yield* logIgnored("github webhook action ignored", delivery, {
      action: payload.action,
      installationId,
      repoId
    })
  })

export const fromSink = (sink: GitHubWebhookMutationSink) =>
  GitHubWebhooks.of({
    handle: Effect.fn("GitHubWebhooks.handle")(function* (
      delivery: GitHubWebhookDelivery
    ) {
      yield* recordDelivery(sink, delivery)
      if (delivery.event === "installation") {
        yield* handleInstallation(sink, delivery)
        return
      }
      if (delivery.event === "installation_repositories") {
        yield* handleInstallationRepositories(sink, delivery)
        return
      }
      if (delivery.event === "pull_request") {
        yield* handlePullRequest(sink, delivery)
        return
      }
      if (delivery.event === "repository") {
        yield* handleRepository(sink, delivery)
        return
      }
      if (delivery.event === "delete") {
        yield* handleBranchRef(delivery, sink.branchDeleted)
        return
      }
      if (delivery.event === "create") {
        yield* handleBranchRef(delivery, sink.branchCreated)
        return
      }
      if (delivery.event === "check_suite") {
        yield* handleCheckSuite(sink, delivery)
        return
      }
      if (delivery.event === "status") {
        yield* handleStatus(sink, delivery)
        return
      }
      yield* logIgnored("github webhook event ignored", delivery)
    })
  })

const disconnectMessage = "GitHub App installation removed"
const suspendMessage = "GitHub App installation suspended"
const repositoryArchivedMessage = "GitHub repository archived"
const repositoryTransferredMessage = "GitHub repository transferred"

const make = Effect.gen(function* () {
  const db = yield* Db
  const sql = yield* SqlClient.SqlClient
  const projectStateCache = yield* ProjectStateCache.ProjectStateCache
  const host = yield* GitHubHost

  const withProjectStateInvalidation = <A, E>(
    installationId: string,
    effect: Effect.Effect<A, E>
  ) =>
    Effect.ensuring(
      effect,
      projectStateCache.invalidateForInstallation(installationId)
    )

  const installationRow = Effect.fn("GitHubWebhooks.installationRow")(
    function* (installationId: string) {
      const rows = yield* db
        .select({
          integrationId: organizationIntegration.id,
          organizationId: organizationIntegration.organizationId
        })
        .from(organizationGithubIntegration)
        .innerJoin(
          organizationIntegration,
          eq(
            organizationIntegration.id,
            organizationGithubIntegration.organizationIntegrationId
          )
        )
        .where(eq(organizationGithubIntegration.installationId, installationId))
        .limit(1)
        .pipe(Effect.orDie)
      return rows[0] ?? null
    }
  )

  const updateProjectRepositories = (
    linkIds: ReadonlyArray<string>,
    status: "active" | "broken" | "disconnected",
    currentStatuses: ReadonlyArray<"active" | "broken" | "disconnected">
  ) =>
    linkIds.length === 0
      ? Effect.void
      : db
          .update(projectGithubRepository)
          .set({ status })
          .where(
            and(
              inArray(projectGithubRepository.projectIntegrationLinkId, [
                ...linkIds
              ]),
              inArray(projectGithubRepository.status, [...currentStatuses])
            )
          )
          .pipe(Effect.orDie)

  const updateProjectLinks = Effect.fn("GitHubWebhooks.updateProjectLinks")(
    function* (
      integrationId: string,
      status: "active" | "broken" | "disconnected",
      currentStatuses: ReadonlyArray<"active" | "broken" | "disconnected">,
      now: Date,
      lastCheckStatus: "ok" | "error",
      lastCheckError: string | null
    ) {
      const links = yield* db
        .update(projectIntegrationLink)
        .set({
          status,
          disconnectedAt: status === "disconnected" ? now : null,
          lastCheckedAt: now,
          lastCheckStatus,
          lastCheckError,
          updatedAt: now
        })
        .where(
          and(
            eq(projectIntegrationLink.organizationIntegrationId, integrationId),
            inArray(projectIntegrationLink.status, [...currentStatuses])
          )
        )
        .returning({ id: projectIntegrationLink.id })
        .pipe(Effect.orDie)
      yield* updateProjectRepositories(
        links.map((link) => link.id),
        status,
        currentStatuses
      )
    }
  )

  const updateInstallation = Effect.fn("GitHubWebhooks.updateInstallation")(
    function* (
      installationId: string,
      status: "active" | "broken" | "disconnected",
      currentStatuses: ReadonlyArray<"active" | "broken" | "disconnected">,
      message: string | null,
      deliveryId: string | null
    ) {
      const row = yield* installationRow(installationId)
      if (!row) {
        yield* Effect.logDebug("github webhook installation unknown").pipe(
          Effect.annotateLogs({
            module: "GitHubWebhooks",
            installationId,
            deliveryId
          })
        )
        return
      }
      if (status !== "active") {
        yield* host.preserveInstallationRepositories([row.integrationId])
      }
      const now = yield* DateTime.nowAsDate
      const lastCheckStatus = status === "broken" ? "error" : "ok"
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* db
              .update(organizationIntegration)
              .set({
                status,
                disconnectedAt: status === "disconnected" ? now : null,
                lastCheckedAt: now,
                lastCheckStatus,
                lastCheckError: message,
                updatedAt: now
              })
              .where(
                and(
                  eq(organizationIntegration.id, row.integrationId),
                  inArray(organizationIntegration.status, [...currentStatuses])
                )
              )
              .pipe(Effect.orDie)
            yield* updateProjectLinks(
              row.integrationId,
              status,
              currentStatuses,
              now,
              lastCheckStatus,
              message
            )
            if (status === "disconnected") {
              yield* db
                .delete(organizationGithubIntegration)
                .where(
                  eq(
                    organizationGithubIntegration.organizationIntegrationId,
                    row.integrationId
                  )
                )
                .pipe(Effect.orDie)
            }
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die))
    }
  )

  const repositoriesRemoved = Effect.fn("GitHubWebhooks.repositoriesRemoved")(
    function* (
      installationId: string,
      repoIds: ReadonlyArray<string>,
      _deliveryId: string | null
    ) {
      if (repoIds.length === 0) return
      const row = yield* installationRow(installationId)
      if (!row) {
        yield* Effect.logDebug("github webhook installation unknown").pipe(
          Effect.annotateLogs({
            module: "GitHubWebhooks",
            installationId,
            deliveryId: _deliveryId
          })
        )
        return
      }
      yield* host.preserveInstallationRepositories([row.integrationId])
      const now = yield* DateTime.nowAsDate
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const links = yield* db
              .select({ id: projectIntegrationLink.id })
              .from(projectGithubRepository)
              .innerJoin(
                projectIntegrationLink,
                eq(
                  projectIntegrationLink.id,
                  projectGithubRepository.projectIntegrationLinkId
                )
              )
              .where(
                and(
                  eq(
                    projectIntegrationLink.organizationIntegrationId,
                    row.integrationId
                  ),
                  eq(
                    projectGithubRepository.organizationId,
                    row.organizationId
                  ),
                  inArray(projectGithubRepository.repoId, [...repoIds]),
                  inArray(projectGithubRepository.status, ["active", "broken"]),
                  inArray(projectIntegrationLink.status, ["active", "broken"])
                )
              )
              .pipe(Effect.orDie)
            const linkIds = links.map((link) => link.id)
            if (linkIds.length === 0) return
            yield* db
              .update(projectIntegrationLink)
              .set({
                status: "disconnected",
                disconnectedAt: now,
                lastCheckedAt: now,
                lastCheckStatus: "ok",
                lastCheckError: null,
                updatedAt: now
              })
              .where(inArray(projectIntegrationLink.id, linkIds))
              .pipe(Effect.orDie)
            yield* updateProjectRepositories(linkIds, "disconnected", [
              "active",
              "broken"
            ])
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die))
    }
  )

  const connectedRepoLinks = Effect.fn("GitHubWebhooks.connectedRepoLinks")(
    function* (
      integrationId: string,
      organizationId: string,
      repoId: string,
      currentStatuses: ReadonlyArray<"active" | "broken" | "disconnected">
    ) {
      const rows = yield* db
        .select({ id: projectIntegrationLink.id })
        .from(projectGithubRepository)
        .innerJoin(
          projectIntegrationLink,
          eq(
            projectIntegrationLink.id,
            projectGithubRepository.projectIntegrationLinkId
          )
        )
        .where(
          and(
            eq(projectIntegrationLink.organizationIntegrationId, integrationId),
            eq(projectGithubRepository.organizationId, organizationId),
            eq(projectGithubRepository.repoId, repoId),
            inArray(projectGithubRepository.status, [...currentStatuses]),
            inArray(projectIntegrationLink.status, [...currentStatuses])
          )
        )
        .pipe(Effect.orDie)
      return rows.map((row) => row.id)
    }
  )

  const writeRepositoryMetadata = (
    linkIds: ReadonlyArray<string>,
    change: GitHubRepositoryMetadataChange
  ) =>
    linkIds.length === 0
      ? Effect.void
      : db
          .update(projectGithubRepository)
          .set({
            repoOwner: change.owner,
            repoName: change.name,
            defaultBranch: change.defaultBranch
          })
          .where(
            inArray(projectGithubRepository.projectIntegrationLinkId, [
              ...linkIds
            ])
          )
          .pipe(Effect.orDie)

  const setRepositoryConnectionStatus = Effect.fn(
    "GitHubWebhooks.setRepositoryConnectionStatus"
  )(function* (
    installationId: string,
    repoId: string,
    status: "active" | "broken" | "disconnected",
    currentStatuses: ReadonlyArray<"active" | "broken" | "disconnected">,
    message: string | null,
    deliveryId: string | null
  ) {
    const row = yield* installationRow(installationId)
    if (!row) {
      yield* Effect.logDebug("github webhook installation unknown").pipe(
        Effect.annotateLogs({
          module: "GitHubWebhooks",
          installationId,
          deliveryId
        })
      )
      return
    }
    if (status !== "active") {
      yield* host.preserveInstallationRepositories([row.integrationId])
    }
    const now = yield* DateTime.nowAsDate
    const lastCheckStatus = status === "broken" ? "error" : "ok"
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const linkIds = yield* connectedRepoLinks(
            row.integrationId,
            row.organizationId,
            repoId,
            currentStatuses
          )
          if (linkIds.length === 0) return
          yield* db
            .update(projectIntegrationLink)
            .set({
              status,
              disconnectedAt: status === "disconnected" ? now : null,
              lastCheckedAt: now,
              lastCheckStatus,
              lastCheckError: message,
              updatedAt: now
            })
            .where(inArray(projectIntegrationLink.id, linkIds))
            .pipe(Effect.orDie)
          yield* updateProjectRepositories(linkIds, status, currentStatuses)
        })
      )
      .pipe(Effect.catchTag("SqlError", Effect.die))
  })

  const repositoryRenamed = Effect.fn("GitHubWebhooks.repositoryRenamed")(
    function* (
      change: GitHubRepositoryMetadataChange,
      deliveryId: string | null
    ) {
      const row = yield* installationRow(change.installationId)
      if (!row) {
        yield* Effect.logDebug("github webhook installation unknown").pipe(
          Effect.annotateLogs({
            module: "GitHubWebhooks",
            installationId: change.installationId,
            deliveryId
          })
        )
        return
      }
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const linkIds = yield* connectedRepoLinks(
              row.integrationId,
              row.organizationId,
              change.repoId,
              ["active", "broken"]
            )
            yield* writeRepositoryMetadata(linkIds, change)
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die))
    }
  )

  const repositoryTransferred = Effect.fn(
    "GitHubWebhooks.repositoryTransferred"
  )(function* (
    change: GitHubRepositoryMetadataChange,
    _deliveryId: string | null
  ) {
    const row = yield* installationRow(change.installationId)
    if (row) {
      yield* host.preserveInstallationRepositories([row.integrationId])
    }
    const now = yield* DateTime.nowAsDate
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const matches = yield* db
            .select({
              id: projectIntegrationLink.id,
              organizationIntegrationId:
                projectIntegrationLink.organizationIntegrationId
            })
            .from(projectGithubRepository)
            .innerJoin(
              projectIntegrationLink,
              eq(
                projectIntegrationLink.id,
                projectGithubRepository.projectIntegrationLinkId
              )
            )
            .where(
              and(
                eq(projectGithubRepository.repoId, change.repoId),
                inArray(projectGithubRepository.status, ["active", "broken"]),
                inArray(projectIntegrationLink.status, ["active", "broken"])
              )
            )
            .pipe(Effect.orDie)
          const retained = row
            ? matches.filter(
                (match) => match.organizationIntegrationId === row.integrationId
              )
            : []
          const lost = matches.filter(
            (match) =>
              !row || match.organizationIntegrationId !== row.integrationId
          )
          yield* writeRepositoryMetadata(
            retained.map((match) => match.id),
            change
          )
          const lostIds = lost.map((match) => match.id)
          if (lostIds.length > 0) {
            yield* db
              .update(projectIntegrationLink)
              .set({
                status: "broken",
                disconnectedAt: null,
                lastCheckedAt: now,
                lastCheckStatus: "error",
                lastCheckError: repositoryTransferredMessage,
                updatedAt: now
              })
              .where(inArray(projectIntegrationLink.id, lostIds))
              .pipe(Effect.orDie)
            yield* updateProjectRepositories(lostIds, "broken", [
              "active",
              "broken"
            ])
          }
        })
      )
      .pipe(Effect.catchTag("SqlError", Effect.die))
  })

  const webhookReceived = Effect.fn("GitHubWebhooks.webhookReceived")(
    function* (installationId: string) {
      const now = yield* DateTime.nowAsDate
      yield* db
        .update(organizationGithubIntegration)
        .set({ lastWebhookAt: now })
        .where(eq(organizationGithubIntegration.installationId, installationId))
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("GitHub webhook delivery not recorded", cause)
          )
        )
    }
  )

  return fromSink({
    webhookReceived,
    installationDeleted: (installationId, deliveryId) =>
      withProjectStateInvalidation(
        installationId,
        updateInstallation(
          installationId,
          "disconnected",
          ["active", "broken"],
          disconnectMessage,
          deliveryId
        )
      ),
    installationSuspended: (installationId, deliveryId) =>
      withProjectStateInvalidation(
        installationId,
        updateInstallation(
          installationId,
          "broken",
          ["active", "broken"],
          suspendMessage,
          deliveryId
        )
      ),
    installationUnsuspended: (installationId, deliveryId) =>
      withProjectStateInvalidation(
        installationId,
        updateInstallation(
          installationId,
          "active",
          ["broken"],
          null,
          deliveryId
        )
      ),
    repositoriesRemoved: (installationId, repoIds, deliveryId) =>
      withProjectStateInvalidation(
        installationId,
        repositoriesRemoved(installationId, repoIds, deliveryId)
      ),
    repositoryRenamed: (change, deliveryId) =>
      withProjectStateInvalidation(
        change.installationId,
        repositoryRenamed(change, deliveryId)
      ),
    repositoryTransferred: (change, deliveryId) =>
      withProjectStateInvalidation(
        change.installationId,
        repositoryTransferred(change, deliveryId)
      ),
    repositoryArchived: (installationId, repoId, deliveryId) =>
      withProjectStateInvalidation(
        installationId,
        setRepositoryConnectionStatus(
          installationId,
          repoId,
          "broken",
          ["active"],
          repositoryArchivedMessage,
          deliveryId
        )
      ),
    repositoryUnarchived: (installationId, repoId, deliveryId) =>
      withProjectStateInvalidation(
        installationId,
        setRepositoryConnectionStatus(
          installationId,
          repoId,
          "active",
          ["broken"],
          null,
          deliveryId
        )
      ),
    repositoryDeleted: (installationId, repoId, deliveryId) =>
      withProjectStateInvalidation(
        installationId,
        setRepositoryConnectionStatus(
          installationId,
          repoId,
          "disconnected",
          ["active", "broken"],
          null,
          deliveryId
        )
      ),
    pullRequestChanged: (change, deliveryId) =>
      withProjectStateInvalidation(
        change.installationId,
        host.pullRequestChanged(change, deliveryId)
      ),
    branchDeleted: (change, deliveryId) =>
      withProjectStateInvalidation(
        change.installationId,
        host.branchDeleted(change, deliveryId)
      ),
    branchCreated: (change, deliveryId) =>
      withProjectStateInvalidation(
        change.installationId,
        host.branchCreated(change, deliveryId)
      ),
    checkStateChanged: (change, deliveryId) =>
      withProjectStateInvalidation(
        change.installationId,
        host.checkStateChanged(change, deliveryId)
      )
  })
})

export const layer = Layer.effect(GitHubWebhooks, make)
