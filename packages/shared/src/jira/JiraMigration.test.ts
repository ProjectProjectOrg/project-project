import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { TagName } from "../tags/Tag"
import { JiraConnection, JiraMigrationConfiguration } from "./JiraMigration"

const decodeUnknownJiraMigrationConfigurationSync = Schema.decodeUnknownSync(
  JiraMigrationConfiguration
)

const decodeUnknownTagNameSync = Schema.decodeUnknownSync(TagName)

const decodeConnection = Schema.decodeUnknownSync(JiraConnection)
const connectedAt = DateTime.makeUnsafe("2026-09-14T12:00:00Z")

describe("JiraMigration schemas", () => {
  it("allows incomplete decision arrays while retaining destination and restriction validation", () => {
    const draft = {
      destination: { name: "Application", slug: "application", key: "APP" },
      identities: [],
      statuses: [],
      issueTypes: [],
      priorities: [],
      tags: [],
      activeFutureSprintChoices: [],
      restrictedContent: { policy: "exclude" },
      skippedAttachmentIds: [],
      attachmentSkipsAccepted: false
    }
    expect(decodeUnknownJiraMigrationConfigurationSync(draft)).toEqual(draft)
    expect(
      decodeUnknownJiraMigrationConfigurationSync({
        ...draft,
        restrictedContent: null
      }).restrictedContent
    ).toBeNull()
    for (const key of ["name", "slug", "key"] as const)
      expect(() =>
        decodeUnknownJiraMigrationConfigurationSync({
          ...draft,
          destination: { ...draft.destination, [key]: "" }
        })
      ).toThrow()
    expect(() =>
      decodeUnknownJiraMigrationConfigurationSync({
        ...draft,
        restrictedContent: {}
      })
    ).toThrow()
  })

  it.each([
    {
      status: "disconnected",
      reconnectReason: null,
      connectedAt: null
    },
    {
      status: "connected",
      reconnectReason: null,
      connectedAt
    },
    {
      status: "reconnect_required",
      reconnectReason: "invalid_grant",
      connectedAt
    },
    {
      status: "reconnect_required",
      reconnectReason: "missing_scopes",
      connectedAt
    }
  ])("decodes the $status connection state", (input) => {
    expect(decodeConnection(input).status).toBe(input.status)
  })

  it.each([
    {
      status: "connected",
      reconnectReason: "invalid_grant",
      connectedAt
    },
    {
      status: "disconnected",
      reconnectReason: "missing_scopes",
      connectedAt: null
    },
    {
      status: "reconnect_required",
      reconnectReason: null,
      connectedAt
    }
  ])("rejects a contradictory connection state", (input) => {
    expect(() => decodeConnection(input)).toThrow()
  })

  it("keeps legacy status mappings and accepts explicit status creation", () => {
    const legacy = decodeUnknownJiraMigrationConfigurationSync({
      destination: { name: "Application", slug: "application", key: "APP" },
      identities: [],
      statuses: [{ jiraStatusId: "1", projectStatusSlug: "in_progress" }],
      issueTypes: [],
      priorities: [],
      tags: [],
      activeFutureSprintChoices: [],
      restrictedContent: { policy: "exclude" },
      skippedAttachmentIds: [],
      attachmentSkipsAccepted: false
    })
    const created = decodeUnknownJiraMigrationConfigurationSync({
      ...legacy,
      statuses: [
        {
          jiraStatusId: "2",
          projectStatusSlug: "ready_for_review",
          createStatus: true
        }
      ]
    })

    expect(legacy.statuses[0]).not.toHaveProperty("createStatus")
    expect(created.statuses[0]?.createStatus).toBe(true)
  })

  it("allows only the reserved component namespace in tag names", () => {
    expect(decodeUnknownTagNameSync("component:payments-platform")).toBe(
      "component:payments-platform"
    )
    expect(() => decodeUnknownTagNameSync("team:payments")).toThrow()
    expect(() =>
      decodeUnknownTagNameSync("component:payments-platform-long")
    ).toThrow()
  })
})
