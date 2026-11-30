// @effect-diagnostics-next-line nodeBuiltinImport:off
import { createHash } from "node:crypto"

import {
  type BranchExists,
  type BranchListResponse,
  type BranchProtected,
  GitHubError,
  type GitHubInstallationAccount,
  GithubRepo,
  GithubRepoPage,
  type GitHubScopeInsufficient,
  type GitHubTokenExpired,
  RateLimited,
  type RawProjectStates,
  type RepoGone,
  type VerifiedInstallationRepo
} from "@pp/shared"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"
import { Octokit } from "octokit"

import { octokitFor } from "./clients"
import {
  githubErrorMessage,
  mapHttpError,
  narrow,
  type TaggedFailure
} from "./errors"
import * as GitHubApps from "./GitHubApps"
import * as GitHubBudget from "./GitHubBudget"
import { GitHubHost } from "./Host"
import * as ProjectState from "./projectState"
import * as ProjectStateCache from "./projectStateCache"
import * as GitHubRequest from "./request"

export type {
  ChecksStatus,
  GitHubInstallationAccount,
  VerifiedInstallationRepo,
  RawBranchEntry,
  RawMergedPullRequest,
  RawProjectStates,
  RawPullRequestText
} from "@pp/shared"

export class GitHub extends Context.Service<
  GitHub,
  Readonly<{
    getInstallationAccount: (
      appId: string,
      installationId: string
    ) => Effect.Effect<
      GitHubInstallationAccount,
      RepoGone | RateLimited | GitHubError
    >
    listInstallationRepos: (
      installationId: string,
      query: string | undefined,
      page: number
    ) => Effect.Effect<GithubRepoPage, RepoGone | RateLimited | GitHubError>
    verifyInstallationRepo: (
      installationId: string,
      owner: string,
      name: string
    ) => Effect.Effect<
      VerifiedInstallationRepo,
      RepoGone | RateLimited | GitHubError
    >
    exchangeAppUserCode: (
      appId: string,
      code: string
    ) => Effect.Effect<string, GitHubError>
    convertAppManifest: (
      code: string
    ) => Effect.Effect<GitHubApps.NewGitHubApp, GitHubError>
    listAppUserInstallations: (
      userAccessToken: string
    ) => Effect.Effect<
      ReadonlyArray<GitHubInstallationAccount>,
      RateLimited | GitHubError
    >
    createBranchAsUser: (
      owner: string,
      name: string,
      branchName: string,
      baseBranch: string,
      userId: string
    ) => Effect.Effect<
      Readonly<{ name: string; sha: string }>,
      | GitHubTokenExpired
      | GitHubScopeInsufficient
      | RepoGone
      | BranchExists
      | BranchProtected
      | RateLimited
      | GitHubError
    >
    openPullRequestAsUser: (
      owner: string,
      name: string,
      args: Readonly<{
        head: string
        base: string
        title: string
        body: string
        draft: boolean
      }>,
      userId: string
    ) => Effect.Effect<
      Readonly<{ number: number; url: string }>,
      | GitHubTokenExpired
      | GitHubScopeInsufficient
      | RepoGone
      | BranchProtected
      | RateLimited
      | GitHubError
    >
    fetchInstallationProjectStates: (
      installationId: string,
      owner: string,
      name: string,
      branches: ReadonlyArray<string>
    ) => Effect.Effect<RawProjectStates, RepoGone | RateLimited | GitHubError>
    discoverInstallationProjectStates: (
      installationId: string,
      owner: string,
      name: string,
      branchQuery: string,
      knownBranches: ReadonlySet<string>,
      reserve?: number
    ) => Effect.Effect<RawProjectStates, RepoGone | RateLimited | GitHubError>
    fetchUserProjectStates: (
      owner: string,
      name: string,
      branches: ReadonlyArray<string>,
      userId: string
    ) => Effect.Effect<
      RawProjectStates,
      GitHubTokenExpired | RepoGone | RateLimited | GitHubError
    >
    discoverUserProjectStates: (
      owner: string,
      name: string,
      branchQuery: string,
      knownBranches: ReadonlySet<string>,
      userId: string
    ) => Effect.Effect<
      RawProjectStates,
      GitHubTokenExpired | RepoGone | RateLimited | GitHubError
    >
    branchExistsUser: (
      owner: string,
      name: string,
      branch: string,
      userId: string
    ) => Effect.Effect<
      boolean,
      GitHubTokenExpired | RepoGone | RateLimited | GitHubError
    >
    listInstallationBranches: (
      installationId: string,
      owner: string,
      name: string,
      query: string | undefined,
      first: number,
      after: string | undefined
    ) => Effect.Effect<BranchListResponse, RepoGone | RateLimited | GitHubError>
    branchExistsInstallation: (
      installationId: string,
      owner: string,
      name: string,
      branch: string
    ) => Effect.Effect<boolean, RepoGone | RateLimited | GitHubError>
    /**
     * A file on the repository's default branch, as bytes, with the
     * installation's access. Null when there's no such file, or it's a
     * folder or larger than `maxBytes`.
     */
    readInstallationFile: (
      installationId: string,
      owner: string,
      name: string,
      path: string,
      maxBytes: number
    ) => Effect.Effect<Uint8Array | null, RateLimited | GitHubError>
  }>
>()("@pp/integration-github/GitHub") {}

export function githubRepoMatchesQuery(
  repo: Readonly<{
    owner?: Readonly<{ login?: string | null }> | null
    name: string
    description?: string | null
  }>,
  query: string
) {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return true
  const owner = repo.owner?.login ?? ""
  const haystack =
    `${owner}/${repo.name} ${owner} ${repo.name} ${repo.description ?? ""}`.toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}

const installationAccount = (
  installation: Readonly<{
    id: number
    account:
      | Readonly<{ id: number; login: string; type?: string }>
      | Readonly<{ id: number; slug: string }>
      | null
  }>
) => {
  const account = installation.account
  if (!account) return null
  return {
    installationId: String(installation.id),
    accountId: String(account.id),
    accountLogin: "login" in account ? account.login : account.slug,
    accountType:
      "type" in account && account.type === "Organization"
        ? "Organization"
        : "User"
  } satisfies GitHubInstallationAccount
}

const make = Effect.gen(function* () {
  const host = yield* GitHubHost
  const apps = yield* GitHubApps.GitHubApps
  const projectStateCache = yield* ProjectStateCache.ProjectStateCache
  const requestState = yield* GitHubRequest.GitHubRequestState
  const budget = yield* GitHubBudget.GitHubBudget

  const provideRequestServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(GitHubRequest.GitHubRequestState, requestState),
      Effect.provideService(GitHubBudget.GitHubBudget, budget)
    )

  const request = <A, EOut extends TaggedFailure>(
    attributes: GitHubRequest.GitHubRequestAttributes,
    fn: (signal: AbortSignal) => Promise<A>,
    narrowErr: (cause: unknown, now: number) => EOut
  ) =>
    GitHubRequest.githubRequest(attributes, fn, narrowErr).pipe(
      provideRequestServices
    )

  const tokenFor = host.userAccessToken

  const installationTokenFor = Effect.fn("GitHub.installationTokenFor")(
    function* (installationId: string) {
      const auth = yield* apps.authForInstallation(installationId)
      const result = yield* Effect.tryPromise({
        try: () =>
          auth({
            type: "installation",
            installationId: Number(installationId)
          }),
        catch: (cause) =>
          new GitHubError({ message: githubErrorMessage(cause) })
      })
      return result.token
    }
  )

  const appToken = (appId: string) =>
    Effect.gen(function* () {
      const auth = yield* apps.auth(appId)
      const result = yield* Effect.tryPromise({
        try: () => auth({ type: "app" }),
        catch: (cause) => new GitHubError({ message: String(cause) })
      })
      return result.token
    })

  const getInstallationAccount = Effect.fn("GitHub.getInstallationAccount")(
    function* (appId: string, installationId: string) {
      const token = yield* appToken(appId)
      const octokit = octokitFor(token)
      const result = yield* request(
        {
          tokenSource: "app",
          operation: "getInstallationAccount",
          scopeKey: appId,
          installationId
        },
        (signal) =>
          octokit.rest.apps.getInstallation({
            installation_id: Number(installationId),
            request: { signal }
          }),
        narrow(["RepoGone"] as const)
      )
      const account = installationAccount(result.data)
      if (!account)
        return yield* new GitHubError({ message: "missing account" })
      return account
    }
  )

  const listInstallationRepos = Effect.fn("GitHub.listInstallationRepos")(
    function* (
      installationId: string,
      query: string | undefined,
      page: number
    ) {
      const token = yield* installationTokenFor(installationId)
      const octokit = octokitFor(token)
      const perPage = 30
      const response = yield* request(
        {
          tokenSource: "installation",
          operation: "listInstallationRepos",
          installationId,
          query: query ?? null,
          page
        },
        (signal) =>
          octokit.rest.apps.listReposAccessibleToInstallation({
            per_page: perPage,
            page,
            request: { signal }
          }),
        narrow(["RepoGone", "RateLimited"] as const)
      )
      const repos = response.data.repositories
        .filter((r) => {
          if (!query) return true
          return githubRepoMatchesQuery(r, query)
        })
        .map((r) =>
          GithubRepo.make({
            id: String(r.id),
            owner: r.owner.login,
            name: r.name,
            defaultBranch: r.default_branch,
            private: r.private,
            description: r.description ?? null
          })
        )
      return {
        repos,
        hasMore: page * perPage < response.data.total_count
      } satisfies GithubRepoPage
    }
  )

  const verifyInstallationRepo = Effect.fn("GitHub.verifyInstallationRepo")(
    function* (installationId: string, owner: string, name: string) {
      const token = yield* installationTokenFor(installationId)
      const octokit = octokitFor(token)
      const response = yield* request(
        {
          tokenSource: "installation",
          operation: "verifyInstallationRepo",
          installationId,
          repoOwner: owner,
          repoName: name
        },
        (signal) =>
          octokit.rest.repos.get({ owner, repo: name, request: { signal } }),
        narrow(["RepoGone"] as const)
      )
      return {
        repoId: String(response.data.id),
        owner: response.data.owner.login,
        name: response.data.name,
        defaultBranch: response.data.default_branch
      } satisfies VerifiedInstallationRepo
    }
  )

  const exchangeAppUserCode = Effect.fn("GitHub.exchangeAppUserCode")(
    function* (appId: string, code: string) {
      const auth = yield* apps.auth(appId)
      const result = yield* Effect.tryPromise({
        try: () => auth({ type: "oauth-user", code }),
        catch: (cause) => new GitHubError({ message: String(cause) })
      }).pipe(
        Effect.annotateLogs({
          module: "GitHub",
          operation: "exchangeAppUserCode",
          tokenSource: "user"
        })
      )
      return result.token
    }
  )

  const convertAppManifest = Effect.fn("GitHub.convertAppManifest")(function* (
    code: string
  ) {
    const octokit = new Octokit({ retry: { enabled: false } })
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        octokit.rest.apps.createFromManifest({ code, request: { signal } }),
      catch: (cause) => new GitHubError({ message: githubErrorMessage(cause) })
    })
    const app = response.data
    if (!app.client_secret || !app.pem || !app.webhook_secret || !app.slug) {
      return yield* new GitHubError({ message: "incomplete GitHub App" })
    }
    return {
      githubAppId: String(app.id),
      slug: app.slug,
      name: app.name,
      ownerLogin:
        app.owner && "login" in app.owner ? (app.owner.login ?? null) : null,
      clientId: app.client_id,
      privateKey: app.pem,
      clientSecret: app.client_secret,
      webhookSecret: app.webhook_secret
    } satisfies GitHubApps.NewGitHubApp
  })

  const listAppUserInstallations = Effect.fn("GitHub.listAppUserInstallations")(
    function* (userAccessToken: string) {
      const octokit = octokitFor(userAccessToken)
      const installations = yield* request(
        {
          tokenSource: "user",
          scopeKey: `app-user:${createHash("sha256").update(userAccessToken).digest("hex")}`,
          operation: "listAppUserInstallations"
        },
        (signal) =>
          octokit.paginate(
            octokit.rest.apps.listInstallationsForAuthenticatedUser,
            {
              per_page: 100,
              request: { signal }
            }
          ),
        narrow(["RateLimited"] as const)
      )
      return installations.flatMap((installation) => {
        const account = installationAccount(installation)
        return account ? [account] : []
      })
    }
  )

  const createBranchAsUser = Effect.fn("GitHub.createBranchAsUser")(function* (
    owner: string,
    name: string,
    branchName: string,
    baseBranch: string,
    userId: string
  ) {
    const token = yield* tokenFor(userId)
    const octokit = octokitFor(token)
    yield* projectStateCache.invalidateForRepo(`${owner}\0${name}`)
    const ctx = {
      tokenSource: "user" as const,
      userId,
      scopeKey: userId,
      repoOwner: owner,
      repoName: name,
      branchName,
      baseBranch
    }
    const base = yield* request(
      { ...ctx, operation: "createBranchAsUser.getBranch" },
      (signal) =>
        octokit.rest.repos.getBranch({
          owner,
          repo: name,
          branch: baseBranch,
          request: { signal }
        }),
      (cause, now) => {
        const err = mapHttpError(cause, now)
        if (Predicate.isTagged(err, "RepoGone")) {
          return new GitHubError({
            message: `base branch "${baseBranch}" not found`
          })
        }
        return err
      }
    )
    const sha = base.data.commit.sha
    yield* request(
      { ...ctx, operation: "createBranchAsUser.createRef" },
      (signal) =>
        octokit.rest.git.createRef({
          owner,
          repo: name,
          ref: `refs/heads/${branchName}`,
          sha,
          request: { signal, retries: 0 }
        }),
      (cause, now) => mapHttpError(cause, now, { branch: branchName })
    ).pipe(
      Effect.ensuring(projectStateCache.invalidateForRepo(`${owner}\0${name}`))
    )
    return { name: branchName, sha }
  })

  const openPullRequestAsUser = Effect.fn("GitHub.openPullRequestAsUser")(
    function* (
      owner: string,
      name: string,
      args: {
        head: string
        base: string
        title: string
        body: string
        draft: boolean
      },
      userId: string
    ) {
      const token = yield* tokenFor(userId)
      const octokit = octokitFor(token)
      yield* projectStateCache.invalidateForRepo(`${owner}\0${name}`)
      const findExisting = request(
        {
          tokenSource: "user",
          scopeKey: userId,
          operation: "openPullRequestAsUser.findExisting",
          repoOwner: owner,
          repoName: name
        },
        async (signal) => {
          const response = await octokit.rest.pulls.list({
            owner,
            repo: name,
            head: `${owner}:${args.head}`,
            base: args.base,
            state: "open",
            per_page: 100,
            request: { signal }
          })
          const existing = response.data.find(
            (pr) =>
              pr.head.ref === args.head &&
              pr.base.ref === args.base &&
              pr.head.repo?.id !== undefined &&
              pr.head.repo.id === pr.base.repo?.id
          )
          return existing
            ? { number: existing.number, url: existing.html_url }
            : null
        },
        narrow([
          "GitHubTokenExpired",
          "GitHubScopeInsufficient",
          "RepoGone",
          "RateLimited"
        ])
      )
      const existing = yield* findExisting
      if (existing) return existing

      return yield* request(
        {
          tokenSource: "user",
          scopeKey: userId,
          operation: "openPullRequestAsUser",
          userId,
          repoOwner: owner,
          repoName: name,
          head: args.head,
          base: args.base,
          draft: args.draft
        },
        (signal) =>
          octokit.rest.pulls.create({
            owner,
            repo: name,
            head: args.head,
            base: args.base,
            title: args.title,
            body: args.body,
            draft: args.draft,
            request: { signal, retries: 0 }
          }),
        (cause, now) => mapHttpError(cause, now, { branch: args.head })
      ).pipe(
        Effect.map((result) => ({
          number: result.data.number,
          url: result.data.html_url
        })),
        Effect.catchTags({
          BranchExists: () =>
            findExisting.pipe(
              Effect.flatMap((existing) =>
                existing
                  ? Effect.succeed(existing)
                  : Effect.fail(
                      new GitHubError({
                        message: "PR already exists for this branch"
                      })
                    )
              )
            )
        }),
        Effect.ensuring(
          projectStateCache.invalidateForRepo(`${owner}\0${name}`)
        )
      )
    }
  )

  const fetchInstallationProjectStates = Effect.fn(
    "GitHub.fetchInstallationProjectStates"
  )(function* (
    installationId: string,
    owner: string,
    name: string,
    branches: ReadonlyArray<string>
  ) {
    const { key, repoKey } = ProjectStateCache.projectStateCacheKey(
      installationId,
      owner,
      name,
      branches
    )
    return yield* projectStateCache.cachedProjectStates(
      key,
      installationId,
      repoKey,
      Effect.gen(function* () {
        const token = yield* installationTokenFor(installationId)
        return yield* ProjectState.fetchProjectStatesWithToken(
          token,
          owner,
          name,
          branches,
          "installation",
          installationId
        ).pipe(provideRequestServices)
      })
    )
  })

  const discoverInstallationProjectStates = Effect.fn(
    "GitHub.discoverInstallationProjectStates"
  )(function* (
    installationId: string,
    owner: string,
    name: string,
    branchQuery: string,
    knownBranches: ReadonlySet<string>,
    reserve?: number
  ) {
    const token = yield* installationTokenFor(installationId)
    return yield* ProjectState.discoverProjectStatesWithToken(
      token,
      owner,
      name,
      branchQuery,
      knownBranches,
      "installation",
      installationId,
      reserve
    ).pipe(provideRequestServices)
  })

  const fetchUserProjectStates = Effect.fn("GitHub.fetchUserProjectStates")(
    function* (
      owner: string,
      name: string,
      branches: ReadonlyArray<string>,
      userId: string
    ) {
      const token = yield* tokenFor(userId)
      return yield* ProjectState.fetchProjectStatesWithToken(
        token,
        owner,
        name,
        branches,
        "user",
        userId
      ).pipe(provideRequestServices)
    }
  )

  const discoverUserProjectStates = Effect.fn(
    "GitHub.discoverUserProjectStates"
  )(function* (
    owner: string,
    name: string,
    branchQuery: string,
    knownBranches: ReadonlySet<string>,
    userId: string
  ) {
    const token = yield* tokenFor(userId)
    return yield* ProjectState.discoverProjectStatesWithToken(
      token,
      owner,
      name,
      branchQuery,
      knownBranches,
      "user",
      userId
    ).pipe(provideRequestServices)
  })

  const branchExistsUser = Effect.fn("GitHub.branchExistsUser")(function* (
    owner: string,
    name: string,
    branch: string,
    userId: string
  ) {
    const token = yield* tokenFor(userId)
    return yield* ProjectState.branchExistsWithToken(
      token,
      owner,
      name,
      branch,
      "user",
      userId
    ).pipe(provideRequestServices)
  })

  const listInstallationBranches = Effect.fn("GitHub.listInstallationBranches")(
    function* (
      installationId: string,
      owner: string,
      name: string,
      query: string | undefined,
      first: number,
      after: string | undefined
    ) {
      const token = yield* installationTokenFor(installationId)
      return yield* ProjectState.listBranchesWithToken(
        token,
        owner,
        name,
        query,
        first,
        after,
        "installation",
        installationId
      ).pipe(provideRequestServices)
    }
  )

  const branchExistsInstallation = Effect.fn("GitHub.branchExistsInstallation")(
    function* (
      installationId: string,
      owner: string,
      name: string,
      branch: string
    ) {
      const token = yield* installationTokenFor(installationId)
      return yield* ProjectState.branchExistsWithToken(
        token,
        owner,
        name,
        branch,
        "installation",
        installationId
      ).pipe(provideRequestServices)
    }
  )

  const readInstallationFile = Effect.fn("GitHub.readInstallationFile")(
    function* (
      installationId: string,
      owner: string,
      name: string,
      path: string,
      maxBytes: number
    ) {
      const token = yield* installationTokenFor(installationId)
      const octokit = octokitFor(token)
      // The JSON form carries the bytes base64-encoded, so images survive.
      const response = yield* request(
        {
          tokenSource: "installation",
          operation: "readInstallationFile",
          installationId,
          repoOwner: owner,
          repoName: name
        },
        (signal) =>
          octokit.rest.repos.getContent({
            owner,
            repo: name,
            path,
            request: { signal }
          }),
        narrow(["RepoGone"] as const)
      ).pipe(Effect.catchTag("RepoGone", () => Effect.succeed(null)))
      const data = response?.data
      if (
        data === undefined ||
        Array.isArray(data) ||
        data.type !== "file" ||
        !("content" in data) ||
        data.size > maxBytes
      ) {
        return null
      }
      return Uint8Array.from(Buffer.from(data.content, "base64"))
    }
  )

  return GitHub.of({
    readInstallationFile,
    getInstallationAccount,
    listInstallationRepos,
    verifyInstallationRepo,
    exchangeAppUserCode,
    convertAppManifest,
    listAppUserInstallations,
    createBranchAsUser,
    openPullRequestAsUser,
    fetchInstallationProjectStates,
    discoverInstallationProjectStates,
    fetchUserProjectStates,
    discoverUserProjectStates,
    branchExistsUser,
    listInstallationBranches,
    branchExistsInstallation
  })
})

export const layer = Layer.effect(GitHub, make)
