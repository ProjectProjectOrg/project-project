import {
  type BranchListResponse,
  GitHubError,
  RateLimited,
  RepoGone
} from "@pp/shared"
import {
  branchMentionsTicketId,
  closingTicketIdsInText,
  ticketIdsInText
} from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import { graphqlFor } from "./clients"
import { narrow } from "./errors"
import type {
  ChecksStatus,
  RawBranchEntry,
  RawMergedPullRequest,
  RawProjectStates,
  RawPullRequestText
} from "./GitHub"
import * as GitHubRequest from "./request"

export const PROJECT_STATE_BRANCH_BATCH_SIZE = 20
const PROJECT_STATE_PULL_REQUEST_BATCH_SIZE = 100
const PROJECT_STATE_DISCOVERY_PAGE_LIMIT = 10

const LIST_BRANCHES_QUERY = /* GraphQL */ `
  query ListBranches(
    $owner: String!
    $name: String!
    $q: String
    $first: Int!
    $after: String
  ) {
    repository(owner: $owner, name: $name) {
      refs(
        refPrefix: "refs/heads/"
        query: $q
        first: $first
        after: $after
        orderBy: { field: TAG_COMMIT_DATE, direction: DESC }
      ) {
        totalCount
        nodes {
          name
          refUpdateRule {
            pattern
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
    ${GitHubRequest.GRAPHQL_RATE_LIMIT_FIELD}
  }
`

const BRANCH_EXISTS_QUERY = /* GraphQL */ `
  query BranchExists($owner: String!, $name: String!, $ref: String!) {
    repository(owner: $owner, name: $name) {
      ref(qualifiedName: $ref) {
        name
      }
    }
    ${GitHubRequest.GRAPHQL_RATE_LIMIT_FIELD}
  }
`

const DISCOVER_BRANCHES_QUERY = /* GraphQL */ `
  query DiscoverBranches(
    $owner: String!
    $name: String!
    $q: String!
    $after: String
    $withPullRequests: Boolean!
  ) {
    repository(owner: $owner, name: $name) {
      defaultBranchRef {
        name
      }
      pullRequests(
        states: [OPEN]
        first: 100
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) @include(if: $withPullRequests) {
        nodes {
          headRefName
          title
          body
          headRepository {
            id
          }
          baseRepository {
            id
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
      refs(
        refPrefix: "refs/heads/"
        query: $q
        first: 100
        after: $after
        orderBy: { field: TAG_COMMIT_DATE, direction: DESC }
      ) {
        nodes {
          name
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
    ${GitHubRequest.GRAPHQL_RATE_LIMIT_FIELD}
  }
`

const OPEN_PULL_REQUESTS_QUERY = /* GraphQL */ `
  query OpenPullRequests($owner: String!, $name: String!, $after: String!) {
    repository(owner: $owner, name: $name) {
      pullRequests(
        states: [OPEN]
        first: 100
        after: $after
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) {
        nodes {
          headRefName
          title
          body
          headRepository {
            id
          }
          baseRepository {
            id
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
    ${GitHubRequest.GRAPHQL_RATE_LIMIT_FIELD}
  }
`

const PullRequestSchema = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  url: Schema.String,
  state: Schema.Literals(["OPEN", "CLOSED", "MERGED"]),
  isDraft: Schema.Boolean,
  headRefName: Schema.String,
  baseRefName: Schema.String,
  stack: Schema.NullOr(Schema.Struct({ baseRefName: Schema.String })),
  headRepository: Schema.NullOr(Schema.Struct({ id: Schema.String })),
  baseRepository: Schema.NullOr(Schema.Struct({ id: Schema.String })),
  mergedAt: Schema.NullOr(Schema.DateFromString),
  commits: Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        commit: Schema.Struct({
          statusCheckRollup: Schema.NullOr(
            Schema.Struct({
              state: Schema.String
            })
          )
        })
      })
    )
  })
})

const PullRequestConnectionSchema = Schema.Struct({
  nodes: Schema.Array(PullRequestSchema),
  pageInfo: Schema.Struct({
    hasNextPage: Schema.Boolean,
    endCursor: Schema.NullOr(Schema.String)
  })
})

type PullRequestNode = typeof PullRequestSchema.Type
const decodePullRequestConnection = Schema.decodeUnknownEffect(
  PullRequestConnectionSchema
)

const OpenPullRequestTextSchema = Schema.Struct({
  headRefName: Schema.String,
  title: Schema.String,
  body: Schema.String,
  headRepository: Schema.NullOr(Schema.Struct({ id: Schema.String })),
  baseRepository: Schema.NullOr(Schema.Struct({ id: Schema.String }))
})

const OpenPullRequestConnectionSchema = Schema.Struct({
  nodes: Schema.Array(OpenPullRequestTextSchema),
  pageInfo: Schema.Struct({
    hasNextPage: Schema.Boolean,
    endCursor: Schema.NullOr(Schema.String)
  })
})

const decodeOpenPullRequestsResponse = Schema.decodeUnknownEffect(
  Schema.Struct({
    repository: Schema.NullOr(
      Schema.Struct({ pullRequests: OpenPullRequestConnectionSchema })
    )
  })
)

const DiscoveredBranchesResponseSchema = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      defaultBranchRef: Schema.NullOr(Schema.Struct({ name: Schema.String })),
      pullRequests: Schema.optional(OpenPullRequestConnectionSchema),
      refs: Schema.Struct({
        nodes: Schema.Array(Schema.Struct({ name: Schema.String })),
        pageInfo: Schema.Struct({
          hasNextPage: Schema.Boolean,
          endCursor: Schema.NullOr(Schema.String)
        })
      })
    })
  )
})

const decodeDiscoveredBranchesResponse = Schema.decodeUnknownEffect(
  DiscoveredBranchesResponseSchema
)

const FetchProjectStateBatchResponseSchema = Schema.Struct({
  repository: Schema.NullOr(
    Schema.StructWithRest(
      Schema.Struct({
        defaultBranchRef: Schema.NullOr(Schema.Struct({ name: Schema.String }))
      }),
      [Schema.Record(Schema.String, Schema.Unknown)]
    )
  )
})

const decodeFetchProjectStateBatchResponse = Schema.decodeUnknownEffect(
  FetchProjectStateBatchResponseSchema
)

type ListBranchesResponse = Readonly<{
  repository: Readonly<{
    refs: Readonly<{
      totalCount: number
      nodes: ReadonlyArray<
        Readonly<{
          name: string
          refUpdateRule: Readonly<{ pattern: string }> | null
        }>
      >
      pageInfo: Readonly<{ hasNextPage: boolean; endCursor: string | null }>
    }>
  }> | null
}>

type BranchExistsResponse = Readonly<{
  repository: Readonly<{
    ref: Readonly<{ name: string }> | null
  }> | null
}>

const mapChecks = (s: string | null | undefined) => {
  if (!s) return "none" satisfies ChecksStatus
  if (s === "SUCCESS") return "passing" satisfies ChecksStatus
  if (
    s === "FAILURE" ||
    s === "ERROR" ||
    s === "TIMED_OUT" ||
    s === "ACTION_REQUIRED" ||
    s === "STARTUP_FAILURE" ||
    s === "CANCELLED"
  )
    return "failing" satisfies ChecksStatus
  if (
    s === "PENDING" ||
    s === "EXPECTED" ||
    s === "QUEUED" ||
    s === "IN_PROGRESS" ||
    s === "WAITING" ||
    s === "REQUESTED"
  )
    return "pending" satisfies ChecksStatus
  return "neutral" satisfies ChecksStatus
}

const isBranchRef = Schema.is(Schema.Struct({ name: Schema.String }))

const isSameRepositoryPullRequest = (
  pr: Pick<PullRequestNode, "headRepository" | "baseRepository">
) =>
  pr.headRepository?.id !== undefined &&
  pr.headRepository.id === pr.baseRepository?.id

const pullRequestTextMentionsTicketId = (pr: RawPullRequestText) =>
  ticketIdsInText(pr.title).size > 0 || closingTicketIdsInText(pr.body).size > 0

const rawPullRequest = (pr: PullRequestNode) =>
  ({
    headRefName: pr.headRefName,
    baseRefName: pr.baseRefName,
    stackBaseRefName: pr.stack?.baseRefName ?? null,
    state: Match.value(pr.state).pipe(
      Match.withReturnType<RawBranchEntry["state"]>(),
      Match.when("MERGED", () => "merged"),
      Match.when("CLOSED", () => "closed"),
      Match.orElse(() => "open")
    ),
    draft: pr.isDraft,
    number: pr.number,
    url: pr.url,
    title: pr.title,
    mergedAt: pr.mergedAt,
    checks: mapChecks(pr.commits.nodes[0]?.commit.statusCheckRollup?.state)
  }) satisfies RawBranchEntry

export const buildProjectStateBatchQuery = (
  branches: ReadonlyArray<string>,
  cursors: ReadonlyMap<string, string> = new Map()
) => {
  const variableDefinitions = branches.flatMap((branch, index) => [
    `$ref${index}: String!`,
    `$headRefName${index}: String!`,
    ...(cursors.has(branch) ? [`$cursor${index}: String`] : [])
  ])
  const branchFields = branches.map(
    (branch, index) => `
      b${index}: ref(qualifiedName: $ref${index}) {
        name
      }
      p${index}: pullRequests(
        states: [OPEN, MERGED, CLOSED]
        headRefName: $headRefName${index}
        first: ${PROJECT_STATE_PULL_REQUEST_BATCH_SIZE}
        ${cursors.has(branch) ? `after: $cursor${index}` : ""}
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) {
        nodes {
          number
          title
          url
          state
          isDraft
          headRefName
          baseRefName
          stack {
            baseRefName
          }
          headRepository {
            id
          }
          baseRepository {
            id
          }
          mergedAt
          commits(last: 1) {
            nodes {
              commit {
                statusCheckRollup {
                  state
                }
              }
            }
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }`
  )
  const query = `
    query FetchProjectStateBatch(
      $owner: String!
      $name: String!
      ${variableDefinitions.join("\n")}
    ) {
      repository(owner: $owner, name: $name) {
        defaultBranchRef {
          name
        }
        ${branchFields.join("\n")}
      }
      ${GitHubRequest.GRAPHQL_RATE_LIMIT_FIELD}
    }
  `
  const variables = branches.reduce<Record<string, string | null>>(
    (accumulator, branch, index) => {
      accumulator[`ref${index}`] = `refs/heads/${branch}`
      accumulator[`headRefName${index}`] = branch
      if (cursors.has(branch)) {
        accumulator[`cursor${index}`] = cursors.get(branch) ?? null
      }
      return accumulator
    },
    {}
  )

  return { query, variables }
}

const requestScope = (
  tokenSource: "user" | "installation",
  scopeKey: string | undefined
) =>
  tokenSource === "installation" && scopeKey !== undefined
    ? { tokenSource, scopeKey, installationId: scopeKey }
    : { tokenSource, scopeKey }

const branchChunks = (branches: ReadonlyArray<string>) => {
  const chunks: Array<ReadonlyArray<string>> = []
  for (
    let index = 0;
    index < branches.length;
    index += PROJECT_STATE_BRANCH_BATCH_SIZE
  ) {
    chunks.push(branches.slice(index, index + PROJECT_STATE_BRANCH_BATCH_SIZE))
  }
  return chunks.length > 0 ? chunks : [[]]
}

const branchListFromResponse = (data: ListBranchesResponse) => {
  if (!data.repository) return null
  return {
    items: data.repository.refs.nodes.map((n) => ({
      name: n.name,
      isProtected: n.refUpdateRule !== null
    })),
    nextCursor: data.repository.refs.pageInfo.hasNextPage
      ? data.repository.refs.pageInfo.endCursor
      : null,
    totalCount: data.repository.refs.totalCount
  } satisfies BranchListResponse
}

const stopAtReserve = (response: Schema.Json, reserve: number | undefined) =>
  Option.match(
    reserve === undefined
      ? Option.none()
      : GitHubRequest.graphqlCostOf(response),
    {
      onNone: () => Effect.void,
      onSome: (cost) =>
        cost.remaining <= cost.limit * (reserve ?? 0)
          ? Effect.fail(
              new RateLimited({
                resetAt: Math.ceil(
                  DateTime.toEpochMillis(DateTime.makeUnsafe(cost.resetAt)) /
                    1000
                )
              })
            )
          : Effect.void
    }
  )

const discoverBranches = (
  gql: ReturnType<typeof graphqlFor>,
  owner: string,
  name: string,
  branchQuery: string,
  tokenSource: "user" | "installation",
  scopeKey: string | undefined,
  reserve: number | undefined
) =>
  Effect.gen(function* () {
    const discoveredBranches: Array<string> = []
    const seenCursors = new Set<string>()
    let after: string | null = null
    let defaultBranch: string | null = null
    const openPullRequests: Array<typeof OpenPullRequestTextSchema.Type> = []
    let openPullRequestPage:
      | typeof OpenPullRequestConnectionSchema.Type.pageInfo
      | null = null
    let discoveryPages = 0
    do {
      const response = yield* GitHubRequest.githubGraphqlRequest(
        {
          ...requestScope(tokenSource, scopeKey),
          operation: "discoverProjectBranches",
          repoOwner: owner,
          repoName: name,
          query: branchQuery,
          first: 100
        },
        (signal) =>
          gql<Schema.Json>(DISCOVER_BRANCHES_QUERY, {
            owner,
            name,
            q: branchQuery,
            after,
            withPullRequests: after === null,
            request: { signal }
          }),
        narrow(["RepoGone", "RateLimited"] as const)
      )
      yield* stopAtReserve(response, reserve)

      const decoded = yield* decodeDiscoveredBranchesResponse(response).pipe(
        Effect.mapError((cause) =>
          GitHubError.invalidResponse("discoverProjectBranches", cause)
        )
      )
      const repository = decoded.repository
      if (!repository) return yield* new RepoGone()
      defaultBranch ??= repository.defaultBranchRef?.name ?? "main"
      if (repository.pullRequests) {
        openPullRequests.push(...repository.pullRequests.nodes)
        openPullRequestPage = repository.pullRequests.pageInfo
      }
      discoveredBranches.push(
        ...repository.refs.nodes.map((branch) => branch.name)
      )
      const pageInfo = repository.refs.pageInfo
      if (!pageInfo.hasNextPage) break
      discoveryPages += 1
      if (discoveryPages >= PROJECT_STATE_DISCOVERY_PAGE_LIMIT) {
        return yield* new GitHubError({
          message: "GitHub branch discovery exceeded the page limit"
        })
      }
      if (!pageInfo.endCursor) {
        return yield* new GitHubError({
          message: "GitHub returned a branch page without a cursor"
        })
      }
      if (seenCursors.has(pageInfo.endCursor)) {
        return yield* new GitHubError({
          message: "GitHub returned a repeated branch page cursor"
        })
      }
      seenCursors.add(pageInfo.endCursor)
      after = pageInfo.endCursor
    } while (true)

    const seenPullRequestCursors = new Set<string>()
    let pullRequestPages = 1
    while (openPullRequestPage?.hasNextPage) {
      const cursor = openPullRequestPage.endCursor
      if (
        cursor === null ||
        seenPullRequestCursors.has(cursor) ||
        pullRequestPages >= PROJECT_STATE_DISCOVERY_PAGE_LIMIT
      ) {
        break
      }
      seenPullRequestCursors.add(cursor)
      pullRequestPages += 1
      const response = yield* GitHubRequest.githubGraphqlRequest(
        {
          ...requestScope(tokenSource, scopeKey),
          operation: "discoverOpenPullRequests",
          repoOwner: owner,
          repoName: name,
          first: 100
        },
        (signal) =>
          gql<Schema.Json>(OPEN_PULL_REQUESTS_QUERY, {
            owner,
            name,
            after: cursor,
            request: { signal }
          }),
        narrow(["RepoGone", "RateLimited"] as const)
      )
      yield* stopAtReserve(response, reserve)

      const decoded = yield* decodeOpenPullRequestsResponse(response).pipe(
        Effect.mapError((cause) =>
          GitHubError.invalidResponse("discoverProjectBranches", cause)
        )
      )
      if (!decoded.repository) return yield* new RepoGone()
      openPullRequests.push(...decoded.repository.pullRequests.nodes)
      openPullRequestPage = decoded.repository.pullRequests.pageInfo
    }

    const openPullRequestText = new Map(
      openPullRequests.flatMap((pr) =>
        pr.headRefName !== defaultBranch &&
        isSameRepositoryPullRequest(pr) &&
        pullRequestTextMentionsTicketId(pr)
          ? [[pr.headRefName, { title: pr.title, body: pr.body }] as const]
          : []
      )
    )
    const branches = [
      ...new Set([
        ...discoveredBranches.filter(
          (branch) => branch !== defaultBranch && branchMentionsTicketId(branch)
        ),
        ...openPullRequestText.keys()
      ])
    ]
    return {
      defaultBranch: defaultBranch ?? "main",
      branches,
      openPullRequestText
    }
  })

export const fetchProjectStatesWithToken = (
  token: string,
  owner: string,
  name: string,
  branches: ReadonlyArray<string>,
  tokenSource: "user" | "installation",
  scopeKey?: string,
  reserve?: number
) =>
  Effect.gen(function* () {
    const fetchedAt = yield* DateTime.nowAsDate
    const gql = graphqlFor(token)
    const requestedBranches = [...new Set(branches)]
    const batches = yield* Effect.forEach(
      branchChunks(requestedBranches),
      (batchBranches) =>
        Effect.gen(function* () {
          const pullRequestsByBranch = new Map<
            string,
            ReadonlyArray<PullRequestNode>
          >()
          const cursors = new Map<string, string>()
          const seenCursors = new Map<string, Set<string>>()
          let pendingBranches = batchBranches
          const existingBranches = new Set<string>()
          let defaultBranch = "main"
          let firstPage = true

          do {
            const batch = buildProjectStateBatchQuery(pendingBranches, cursors)
            const response = yield* GitHubRequest.githubGraphqlRequest(
              {
                ...requestScope(tokenSource, scopeKey),
                operation: "fetchProjectStateBatch",
                repoOwner: owner,
                repoName: name,
                branches: pendingBranches.length
              },
              (signal) =>
                gql<Schema.Json>(batch.query, {
                  owner,
                  name,
                  ...batch.variables,
                  request: { signal }
                }),
              narrow(["RepoGone", "RateLimited"] as const)
            )
            yield* stopAtReserve(response, reserve)
            const decodedResponse = yield* decodeFetchProjectStateBatchResponse(
              response
            ).pipe(
              Effect.mapError((cause) =>
                GitHubError.invalidResponse("fetchProjectStateBatch", cause)
              )
            )
            const repository = decodedResponse.repository
            if (!repository) return yield* new RepoGone()
            if (firstPage) {
              defaultBranch = repository.defaultBranchRef?.name ?? "main"
              for (const [index] of batchBranches.entries()) {
                const branch = repository[`b${index}`]
                if (isBranchRef(branch)) existingBranches.add(branch.name)
              }
              firstPage = false
            }

            const nextPendingBranches: Array<string> = []
            for (const [index, branch] of pendingBranches.entries()) {
              const pullRequests = repository[`p${index}`]
              const decodedPullRequests = yield* decodePullRequestConnection(
                pullRequests
              ).pipe(
                Effect.mapError((cause) =>
                  GitHubError.invalidResponse("fetchProjectStateBatch", cause)
                )
              )

              const existing = pullRequestsByBranch.get(branch) ?? []
              pullRequestsByBranch.set(branch, [
                ...existing,
                ...decodedPullRequests.nodes.filter(
                  (pr) =>
                    pr.headRefName === branch && isSameRepositoryPullRequest(pr)
                )
              ])

              const pageInfo = decodedPullRequests.pageInfo
              if (pageInfo.hasNextPage) {
                const endCursor = pageInfo.endCursor
                const branchCursors = seenCursors.get(branch) ?? new Set()
                if (!endCursor) {
                  return yield* new GitHubError({
                    message: "GitHub returned a page without a cursor"
                  })
                }
                if (branchCursors.has(endCursor)) {
                  return yield* new GitHubError({
                    message: "GitHub returned a repeated page cursor"
                  })
                }
                branchCursors.add(endCursor)
                seenCursors.set(branch, branchCursors)
                cursors.set(branch, endCursor)
                nextPendingBranches.push(branch)
              }
            }
            pendingBranches = nextPendingBranches
          } while (pendingBranches.length > 0)

          return { defaultBranch, existingBranches, pullRequestsByBranch }
        }),
      { concurrency: 2 }
    )

    const existingBranches = new Set(
      batches.flatMap((batch) => [...batch.existingBranches])
    )
    const prByBranch = new Map<string, RawBranchEntry>()
    const mergedPrsByBranch = new Map<
      string,
      ReadonlyArray<RawMergedPullRequest>
    >()
    for (const batch of batches) {
      for (const [branch, pullRequests] of batch.pullRequestsByBranch) {
        const latestPr =
          pullRequests.find((pr) => pr.state === "OPEN") ?? pullRequests[0]
        if (latestPr) prByBranch.set(branch, rawPullRequest(latestPr))
        const mergedPrs = pullRequests.flatMap((pr) =>
          pr.state === "MERGED"
            ? [
                {
                  ...rawPullRequest(pr),
                  state: "merged"
                } satisfies RawMergedPullRequest
              ]
            : []
        )
        if (mergedPrs.length > 0) mergedPrsByBranch.set(branch, mergedPrs)
      }
    }
    return {
      defaultBranch: batches[0]?.defaultBranch ?? "main",
      existingBranches,
      prByBranch,
      mergedPrsByBranch,
      fetchedAt,
      openPullRequestText: new Map()
    } satisfies RawProjectStates
  })

export const discoverProjectStatesWithToken = (
  token: string,
  owner: string,
  name: string,
  branchQuery: string,
  knownBranches: ReadonlySet<string>,
  tokenSource: "user" | "installation",
  scopeKey?: string,
  reserve?: number
) =>
  Effect.gen(function* () {
    const discovered = yield* discoverBranches(
      graphqlFor(token),
      owner,
      name,
      branchQuery,
      tokenSource,
      scopeKey,
      reserve
    )
    const newBranches = discovered.branches.filter(
      (branch) => !knownBranches.has(branch)
    )
    const states: RawProjectStates =
      newBranches.length === 0
        ? {
            defaultBranch: discovered.defaultBranch,
            existingBranches: new Set(),
            prByBranch: new Map(),
            mergedPrsByBranch: new Map(),
            openPullRequestText: new Map(),
            fetchedAt: yield* DateTime.nowAsDate
          }
        : yield* fetchProjectStatesWithToken(
            token,
            owner,
            name,
            newBranches,
            tokenSource,
            scopeKey,
            reserve
          )
    return {
      ...states,
      defaultBranch: discovered.defaultBranch,
      existingBranches: new Set([
        ...states.existingBranches,
        ...discovered.branches.filter((branch) => knownBranches.has(branch))
      ]),
      openPullRequestText: discovered.openPullRequestText
    } satisfies RawProjectStates
  })

export const listBranchesWithToken = (
  token: string,
  owner: string,
  name: string,
  query: string | undefined,
  first: number,
  after: string | undefined,
  tokenSource: "user" | "installation",
  scopeKey?: string
) =>
  Effect.gen(function* () {
    const gql = graphqlFor(token)
    const data = yield* GitHubRequest.githubGraphqlRequest(
      {
        ...requestScope(tokenSource, scopeKey),
        operation: "listBranches",
        repoOwner: owner,
        repoName: name,
        query: query ?? null,
        first,
        after: after ?? null
      },
      (signal) =>
        gql<ListBranchesResponse>(LIST_BRANCHES_QUERY, {
          owner,
          name,
          q: query ?? null,
          first,
          after: after ?? null,
          request: { signal }
        }),
      narrow(["RepoGone", "RateLimited"] as const)
    )
    const result = branchListFromResponse(data)
    if (!result) return yield* new RepoGone()
    return result
  })

export const branchExistsWithToken = (
  token: string,
  owner: string,
  name: string,
  branch: string,
  tokenSource: "user" | "installation",
  scopeKey?: string
) =>
  Effect.gen(function* () {
    const gql = graphqlFor(token)
    const data = yield* GitHubRequest.githubGraphqlRequest(
      {
        ...requestScope(tokenSource, scopeKey),
        operation: "branchExists",
        repoOwner: owner,
        repoName: name,
        branch
      },
      (signal) =>
        gql<BranchExistsResponse>(BRANCH_EXISTS_QUERY, {
          owner,
          name,
          ref: `refs/heads/${branch}`,
          request: { signal }
        }),
      narrow(["RepoGone", "RateLimited"] as const)
    )
    if (!data.repository) return yield* new RepoGone()
    return data.repository.ref !== null
  })
