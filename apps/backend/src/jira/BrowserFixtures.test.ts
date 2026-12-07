import { it } from "@effect/vitest"
import * as Client from "@pp/integration-jira/Client"
import * as Credentials from "@pp/integration-jira/Credentials"
import * as Transport from "@pp/integration-jira/Transport"
import { Effect, Layer, Redacted } from "effect"
import { describe, expect } from "vitest"

import {
  JiraBrowserScenario,
  createJiraBrowserFixture
} from "./BrowserFixtures"

const fixtureClient = Effect.fn("fixtureClient")(function* (
  scenario: JiraBrowserScenario
) {
  const fixture = yield* createJiraBrowserFixture(scenario)
  const credentials = Credentials.JiraCredentials.of({
    status: () => Effect.die("unused"),
    beginConnect: () => Effect.die("unused"),
    completeConnect: () => Effect.die("unused"),
    completeConnectWithReturnPath: () => Effect.die("unused"),
    returnPathForState: () => Effect.die("unused"),
    disconnect: () => Effect.die("unused"),
    accessTokenFor: () =>
      Effect.succeed({ token: Redacted.make("fixture-access-token") }),
    markReconnectRequired: () => Effect.void
  })
  const layer = Client.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(Transport.JiraTransport, fixture.transport),
        Layer.succeed(Credentials.JiraCredentials, credentials)
      )
    )
  )
  const client = yield* Client.JiraClient.pipe(Effect.provide(layer))
  return { client, fixture }
})

describe("Jira browser fixtures", () => {
  it.effect(
    "decodes paginated issues and dependent collections through the real client",
    () =>
      Effect.gen(function* () {
        const { client, fixture } = yield* fixtureClient("happy_path")
        const scope = { userId: "fixture-user-1", cloudId: "fixture-cloud-1" }
        const firstIssues = yield* client.searchIssuesPage({
          ...scope,
          jql: "project = APP ORDER BY key ASC",
          fields: ["summary"]
        })
        const secondIssues = yield* client.searchIssuesPage({
          ...scope,
          jql: "project = APP ORDER BY key ASC",
          fields: ["summary"],
          nextPageToken: firstIssues.nextPageToken
        })
        const issues = [...firstIssues.values, ...secondIssues.values]
        const bothPages = <A>(
          page: (
            startAt: number
          ) => Effect.Effect<
            Readonly<{ values: ReadonlyArray<A> }>,
            Client.JiraCallError
          >
        ) =>
          Effect.all([page(0), page(100)]).pipe(
            Effect.map((pages) => pages.flatMap(({ values }) => values))
          )
        const issue = { ...scope, issueIdOrKey: "APP-1" }
        const comments = yield* bothPages((startAt) =>
          client.commentsPage({ ...issue, startAt })
        )
        const worklogs = yield* bothPages((startAt) =>
          client.worklogsPage({ ...issue, startAt })
        )
        const changelogs = yield* bothPages((startAt) =>
          client.changelogsPage({ ...issue, startAt })
        )
        const secondIssueComments = (yield* client.commentsPage({
          ...scope,
          issueIdOrKey: "APP-2"
        })).values

        expect(issues.map(({ key }) => key)).toEqual(["APP-1", "APP-2"])
        expect(issues[0]?.fields.attachment).toMatchObject([
          { id: "attachment-1", mimeType: "text/plain" },
          { id: "attachment-2", mimeType: "image/png" },
          { id: "attachment-3", mimeType: "video/mp4" }
        ])
        expect(comments.map(({ id }) => id)).toEqual(["comment-1", "comment-2"])
        expect(worklogs.map(({ id }) => id)).toEqual(["worklog-1", "worklog-2"])
        expect(changelogs.map(({ id }) => id)).toEqual([
          "changelog-1",
          "changelog-2"
        ])
        expect(secondIssueComments).toEqual([])
        expect(
          (yield* fixture.calls).map(({ operation, page }) => [operation, page])
        ).toEqual([
          ["issues", "first"],
          ["issues", "issues-2"],
          ["comments", "APP-1:0"],
          ["comments", "APP-1:100"],
          ["worklogs", "APP-1:0"],
          ["worklogs", "APP-1:100"],
          ["changelogs", "APP-1:0"],
          ["changelogs", "APP-1:100"],
          ["comments", "APP-2:0"]
        ])
        expect(yield* fixture.callCounts).toEqual({
          "changelogs:APP-1:0": 1,
          "changelogs:APP-1:100": 1,
          "comments:APP-1:0": 1,
          "comments:APP-1:100": 1,
          "comments:APP-2:0": 1,
          "issues:first": 1,
          "issues:issues-2": 1,
          "worklogs:APP-1:0": 1,
          "worklogs:APP-1:100": 1
        })
      })
  )
})
