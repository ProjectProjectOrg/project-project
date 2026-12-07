import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { Comment, CreateCommentInput, UpdateCommentInput } from "./Comment"

const decodeUnknownCommentSync = Schema.decodeUnknownSync(Comment)

describe("Comment", () => {
  it("rejects imported authors on native comments", () => {
    expect(() =>
      decodeUnknownCommentSync({
        id: "c_invalid",
        ticketId: "T-1",
        projectSlug: "project",
        author: {
          kind: "imported",
          displayName: "Former Jira User",
          source: "jira",
          sourceId: "jira-account-1"
        },
        origin: "native",
        body: "Invalid attribution",
        createdAt: "2026-05-07T10:00:00.000Z",
        editedAt: null
      })
    ).toThrow()
  })
})

describe("native comment inputs", () => {
  it.each([
    Schema.decodeSync(CreateCommentInput),
    Schema.decodeSync(UpdateCommentInput)
  ])("retains the 1 to 20,000 character limit", (decode) => {
    expect(() => decode({ body: "" })).toThrow()
    expect(decode({ body: "x".repeat(20_000) }).body).toHaveLength(20_000)
    expect(() => decode({ body: "x".repeat(20_001) })).toThrow()
  })
})
