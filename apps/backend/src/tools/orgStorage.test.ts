import { it } from "@effect/vitest"
import { accessLayer, orgScope } from "@pp/core/access/testing"
import * as TicketActivityFeed from "@pp/core/activity/TicketActivityFeed"
import * as TicketDescriptionHistory from "@pp/core/activity/TicketDescriptionHistory"
import * as AttachmentUploads from "@pp/core/attachments/AttachmentUploads"
import * as BetterAuth from "@pp/core/auth/BetterAuth"
import * as Comments from "@pp/core/comments/Comments"
import * as Docs from "@pp/core/docs/Docs"
import * as DocRooms from "@pp/core/docs/rooms/DocRooms"
import * as ProjectGitAutomation from "@pp/core/git/ProjectGitAutomation"
import * as TicketBranches from "@pp/core/git/TicketBranches"
import * as TicketGitSync from "@pp/core/git/TicketGitSync"
import * as GroupDocs from "@pp/core/groups/GroupDocs"
import * as Groups from "@pp/core/groups/Groups"
import * as Inbox from "@pp/core/inbox/Inbox"
import * as Library from "@pp/core/library/Library"
import * as ProjectDocs from "@pp/core/projects/ProjectDocs"
import * as ProjectMembers from "@pp/core/projects/ProjectMembers"
import * as Projects from "@pp/core/projects/Projects"
import * as ProjectStatuses from "@pp/core/projects/ProjectStatuses"
import * as OrgStorage from "@pp/core/storage/OrgStorage"
import * as TicketSubscriptions from "@pp/core/subscriptions/TicketSubscriptions"
import * as Tags from "@pp/core/tags/Tags"
import * as TicketCommands from "@pp/core/tickets/TicketCommands"
import * as TicketDocs from "@pp/core/tickets/TicketDocs"
import * as TicketIndex from "@pp/core/tickets/TicketIndex"
import * as TicketIndexMaintenance from "@pp/core/tickets/TicketIndexMaintenance"
import * as TicketMoves from "@pp/core/tickets/TicketMoves"
import * as TicketQueries from "@pp/core/tickets/TicketQueries"
import * as Users from "@pp/core/users/Users"
import {
  CurrentUser,
  ActivityActor,
  Tools,
  NotFound,
  Org,
  OrgScope,
  OrgStorageStatus,
  User
} from "@pp/shared"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import { describe, expect } from "vitest"

import { callTool } from "./testing"

const decodeGetOrgOutput = Schema.decodeUnknownEffect(
  Tools.tools.get_org.successSchema
)
const encodeGetOrgOutput = Schema.encodeEffect(
  Tools.tools.get_org.successSchema
)

const user = Schema.decodeSync(User)({
  id: "user-1",
  email: "user@example.com",
  name: "User",
  username: null,
  image: null,
  createdAt: "2026-09-08T00:00:00Z",
  activeOrgSlug: null,
  personalGithub: { connected: false },
  settings: {
    avatarSource: null,
    editorPreference: "vscode",
    chipColors: "flat",
    timeZone: null
  },
  personalEverhour: {
    connected: false,
    everhourUserId: null,
    name: null,
    email: null,
    lastVerifiedAt: null,
    lastCheckError: null
  },
  avatarOptions: []
})
const org = Schema.decodeSync(Org)({
  slug: "acme",
  name: "Acme",
  role: "member"
})
const status = Schema.decodeSync(OrgStorageStatus)({
  status: "active",
  endpoint: "https://storage.example.test",
  bucket: "private-bucket",
  region: "auto",
  keyPrefix: "private-prefix",
  accessKeyIdMasked: "****1234",
  forcePathStyle: true,
  connectedAt: "2026-09-08T00:00:00Z",
  lastCheckedAt: "2026-09-08T11:00:00Z",
  lastCheckError: "private upstream details"
})
const unused = Layer.mergeAll(
  Layer.mock(AttachmentUploads.AttachmentUploads, {}),
  Layer.mock(Projects.Projects, {}),
  Layer.mock(ProjectMembers.ProjectMembers, {}),
  Layer.mergeAll(
    Layer.mock(TicketCommands.TicketCommands, {}),
    Layer.mock(TicketMoves.TicketMoves, {}),
    Layer.mock(TicketBranches.TicketBranches, {}),
    Layer.mock(TicketGitSync.TicketGitSync, {}),
    Layer.mock(TicketQueries.TicketQueries, {})
  ),
  Layer.mock(Comments.Comments, {}),
  Layer.mock(Docs.Docs, {}),
  Layer.mock(DocRooms.DocRooms, {}),
  Layer.mock(TicketSubscriptions.TicketSubscriptions, {}),
  Layer.mock(Inbox.Inbox, {}),
  Layer.mock(Groups.Groups, {}),
  Layer.mock(Tags.Tags, {}),
  Layer.mock(Users.Users, {}),
  Layer.mock(ProjectDocs.ProjectDocs, {}),
  Layer.mock(GroupDocs.GroupDocs, {}),
  Layer.mock(TicketDocs.TicketDocs, {}),
  Layer.mock(TicketActivityFeed.TicketActivityFeed, {}),
  Layer.mock(TicketDescriptionHistory.TicketDescriptionHistory, {}),
  Layer.mock(TicketIndex.TicketIndex, {}),
  Layer.mock(TicketIndexMaintenance.TicketIndexMaintenance, {}),
  Layer.mock(ProjectStatuses.ProjectStatuses, {}),
  Layer.mock(ProjectGitAutomation.ProjectGitAutomation, {}),
  Layer.mock(Library.Library, {})
)

const fixture = (
  options: {
    state?: OrgStorageStatus["status"]
    denied?: "access" | "organization"
  } = {}
) => {
  const calls: Array<{ operation: string; userId: string; orgSlug: string }> =
    []
  const layer = Layer.mergeAll(
    unused,
    accessLayer(
      options.denied === "access"
        ? {}
        : { org: orgScope(org.role, { userId: user.id }) }
    ),
    Layer.succeed(CurrentUser, user),
    Layer.succeed(ActivityActor, ActivityActor.user(user.id)),
    Layer.mock(BetterAuth.BetterAuth, {
      getOrganization: (userId, orgSlug) => {
        calls.push({ operation: "organization", userId, orgSlug })
        return options.denied === "organization"
          ? Effect.fail(new NotFound())
          : Effect.succeed(org)
      }
    }),
    Layer.mock(OrgStorage.OrgStorage, {
      getStatus: () =>
        Effect.map(OrgScope, (scope) => {
          calls.push({
            operation: "storage",
            userId: scope.userId,
            orgSlug: scope.orgSlug
          })
          return {
            ...status,
            status: options.state ?? status.status,
            lastCheckedAt:
              options.state === "not_connected" ? null : status.lastCheckedAt
          }
        })
    })
  )
  return {
    calls,
    get: callTool(
      "get_org",
      { orgSlug: org.slug },
      user,
      decodeGetOrgOutput
    ).pipe(Effect.provide(layer))
  }
}

describe("MCP organization storage availability", () => {
  it.effect.each(["not_connected", "active", "broken"] as const)(
    "returns stored %s status without configuration or upstream details",
    (state) =>
      Effect.gen(function* () {
        const f = fixture({ state })
        const result = yield* f.get
        const expected = {
          ...org,
          storage: {
            status: state,
            lastCheckedAt:
              state === "not_connected" ? null : "2026-09-08T11:00:00.000Z"
          }
        }
        const encoded = yield* encodeGetOrgOutput(result)
        expect(encoded).toEqual(expected)
        expect(Object.keys(result.storage).toSorted()).toEqual([
          "lastCheckedAt",
          "status"
        ])
        expect(f.calls).toEqual([
          { operation: "organization", userId: user.id, orgSlug: org.slug },
          { operation: "storage", userId: user.id, orgSlug: org.slug }
        ])
      })
  )

  it.effect.each(["access", "organization"] as const)(
    "propagates denied %s instead of reporting disconnected storage",
    (denied) =>
      Effect.gen(function* () {
        const f = fixture({ denied })
        expect((yield* Effect.flip(f.get)).error).toBe("NotFound")
        expect(f.calls.map((call) => call.operation)).toEqual(
          denied === "access" ? [] : ["organization"]
        )
      })
  )
})
