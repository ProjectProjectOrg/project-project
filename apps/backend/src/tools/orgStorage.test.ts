import { it } from "@effect/vitest"
import { accessLayer, orgScope } from "@pp/server-core/access/testing"
import * as TicketActivityFeed from "@pp/server-core/activity/TicketActivityFeed"
import * as TicketDescriptionHistory from "@pp/server-core/activity/TicketDescriptionHistory"
import * as AttachmentUploads from "@pp/server-core/attachments/AttachmentUploads"
import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import * as Comments from "@pp/server-core/comments/Comments"
import * as Docs from "@pp/server-core/docs/Docs"
import * as DocRooms from "@pp/server-core/docs/rooms/DocRooms"
import * as ProjectGitAutomation from "@pp/server-core/git/ProjectGitAutomation"
import * as TicketBranches from "@pp/server-core/git/TicketBranches"
import * as TicketGitSync from "@pp/server-core/git/TicketGitSync"
import * as GroupDocs from "@pp/server-core/groups/GroupDocs"
import * as Groups from "@pp/server-core/groups/Groups"
import * as Inbox from "@pp/server-core/inbox/Inbox"
import * as Library from "@pp/server-core/library/Library"
import * as ProjectDocs from "@pp/server-core/projects/ProjectDocs"
import * as ProjectMembers from "@pp/server-core/projects/ProjectMembers"
import * as Projects from "@pp/server-core/projects/Projects"
import * as ProjectStatuses from "@pp/server-core/projects/ProjectStatuses"
import * as OrgStorage from "@pp/server-core/storage/OrgStorage"
import * as TicketSubscriptions from "@pp/server-core/subscriptions/TicketSubscriptions"
import * as Tags from "@pp/server-core/tags/Tags"
import * as TicketCommands from "@pp/server-core/tickets/TicketCommands"
import * as TicketDocs from "@pp/server-core/tickets/TicketDocs"
import * as TicketIndex from "@pp/server-core/tickets/TicketIndex"
import * as TicketIndexMaintenance from "@pp/server-core/tickets/TicketIndexMaintenance"
import * as TicketMoves from "@pp/server-core/tickets/TicketMoves"
import * as TicketQueries from "@pp/server-core/tickets/TicketQueries"
import * as Users from "@pp/server-core/users/Users"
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
      Tools.tools.get_org.successSchema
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
