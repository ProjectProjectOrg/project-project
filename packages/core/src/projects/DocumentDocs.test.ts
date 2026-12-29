import { it } from "@effect/vitest"
import * as DateTime from "effect/DateTime"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import { expect } from "vitest"

const isoDate = (s: string) => DateTime.toDate(DateTime.makeUnsafe(s))
import {
  ContentHash,
  GroupColor,
  GroupId,
  NotFound,
  ProjectKey,
  TagName,
  TicketId,
  TicketStatus,
  TypeKey,
  TicketRank
} from "@pp/shared"

import { testActivityLayer } from "../activity/testing"
import {
  COMMENTS_END,
  splitDescriptionAndCommentsRegion
} from "../comments/comments-region"
import * as GroupDocs from "../groups/GroupDocs"
import * as KeyedLock from "../locks/KeyedLock"
import {
  COMMENTS_START,
  markdownFileContent,
  parseMarkdownFile,
  ticketFileBody
} from "../markdown/fileContent"
import * as Markdown from "../markdown/Markdown"
import { FakeTicketPublishing } from "../tickets/testing"
import * as TicketDocs from "../tickets/TicketDocs"
import { FinishedStatuses } from "./FinishedStatuses"
import * as ProjectDocs from "./ProjectDocs"

const groupId = Schema.decodeUnknownSync(GroupId)
const ticketId = Schema.decodeUnknownSync(TicketId)
const ticketStatus = Schema.decodeUnknownSync(TicketStatus)
const projectKey = Schema.decodeUnknownSync(ProjectKey)
const tagName = Schema.decodeUnknownSync(TagName)
const groupColor = Schema.decodeUnknownSync(GroupColor)

function unexpectedMarkdownCall(method: string) {
  return Effect.die(new Error(`unexpected Markdown.${method} call`))
}

function makeMarkdown(overrides: Partial<Markdown.Markdown["Service"]>) {
  const service = {
    root: "/tmp/projectproject-test",
    projectDir: (orgSlug: string, projectSlug: string) =>
      `/tmp/projectproject-test/orgs/${orgSlug}/projects/${projectSlug}`,
    readProjectFile: () => unexpectedMarkdownCall("readProjectFile"),
    readProjectFileRaw: () => unexpectedMarkdownCall("readProjectFileRaw"),
    writeProjectFile: () => unexpectedMarkdownCall("writeProjectFile"),
    removeProjectDir: () => unexpectedMarkdownCall("removeProjectDir"),
    readTicketFile: () => unexpectedMarkdownCall("readTicketFile"),
    readTicketParts: () => unexpectedMarkdownCall("readTicketParts"),
    readTicketFileRaw: () => unexpectedMarkdownCall("readTicketFileRaw"),
    createTicketFile: () => unexpectedMarkdownCall("createTicketFile"),
    writeTicketFile: () => unexpectedMarkdownCall("writeTicketFile"),
    writeTicketFileRaw: () => unexpectedMarkdownCall("writeTicketFileRaw"),
    writeTicketWithRegion: () =>
      unexpectedMarkdownCall("writeTicketWithRegion"),
    removeTicketFile: () => unexpectedMarkdownCall("removeTicketFile"),
    scanTicketFiles: () => unexpectedMarkdownCall("scanTicketFiles"),
    listTicketIds: () => unexpectedMarkdownCall("listTicketIds"),
    readGroupFile: () => unexpectedMarkdownCall("readGroupFile"),
    readGroupFileRaw: () => unexpectedMarkdownCall("readGroupFileRaw"),
    createGroupFile: () => unexpectedMarkdownCall("createGroupFile"),
    writeGroupFile: () => unexpectedMarkdownCall("writeGroupFile"),
    writeGroupFileIfExists: () =>
      unexpectedMarkdownCall("writeGroupFileIfExists"),
    removeGroupFile: () => unexpectedMarkdownCall("removeGroupFile"),
    listGroupIds: () => unexpectedMarkdownCall("listGroupIds"),
    libraryDir: () => "/tmp/projectproject-test/library",
    listLibraryFiles: () => unexpectedMarkdownCall("listLibraryFiles"),
    writeLibraryFile: () => unexpectedMarkdownCall("writeLibraryFile"),
    readOrgLibraryFile: () => unexpectedMarkdownCall("readOrgLibraryFile"),
    writeOrgLibraryFile: () => unexpectedMarkdownCall("writeOrgLibraryFile"),
    removeOrgLibraryFile: () => unexpectedMarkdownCall("removeOrgLibraryFile"),
    removeLibraryFile: () => unexpectedMarkdownCall("removeLibraryFile"),
    listOrgSlugs: () => unexpectedMarkdownCall("listOrgSlugs"),
    listProjectSlugs: () => unexpectedMarkdownCall("listProjectSlugs"),
    listLegacyTemplateFiles: () =>
      unexpectedMarkdownCall("listLegacyTemplateFiles"),
    removeLegacyTemplatesDir: () =>
      unexpectedMarkdownCall("removeLegacyTemplatesDir"),
    docsDir: () => unexpectedMarkdownCall("docsDir"),
    listPersonalDocOwners: () =>
      unexpectedMarkdownCall("listPersonalDocOwners"),
    saveDescriptionSnapshot: () =>
      unexpectedMarkdownCall("saveDescriptionSnapshot"),
    readDescriptionSnapshot: () =>
      unexpectedMarkdownCall("readDescriptionSnapshot"),
    existingDescriptionSnapshots: () =>
      unexpectedMarkdownCall("existingDescriptionSnapshots"),
    copyDescriptionSnapshots: () =>
      unexpectedMarkdownCall("copyDescriptionSnapshots"),
    removeDescriptionSnapshots: () =>
      unexpectedMarkdownCall("removeDescriptionSnapshots"),
    ...overrides
  } satisfies Markdown.Markdown["Service"]

  return Layer.succeed(Markdown.Markdown, service)
}

const project = {
  orgSlug: "org",
  organizationId: "org",
  projectId: "project",
  slug: "project"
}

it.effect("TicketDocs reads ticket frontmatter as a typed document", () =>
  Effect.gen(function* () {
    const docs = yield* TicketDocs.TicketDocs
    const document = yield* docs.read("org", "project", "T-1")

    expect(document).toMatchObject({
      id: "T-1",
      title: "Fix auth",
      status: ticketStatus("todo"),
      type: TypeKey.make("bug"),
      priority: "med",
      tags: [],
      branch: null,
      pr: null,
      prState: null,
      lastTransitionedPr: null,
      assignees: ["user-1"],
      createdBy: "user-2",
      body: "# Fix auth\n",
      commentsRegion: "<!-- pp:comments:start -->\n<!-- pp:comments:end -->"
    })
    expect(document.createdAt.toISOString()).toBe("2026-01-01T00:00:00.000Z")
    expect(document.updatedAt.toISOString()).toBe("2026-01-02T00:00:00.000Z")
  }).pipe(
    Effect.provide(
      TicketDocs.layer.pipe(
        Layer.provide(FakeTicketPublishing),
        Layer.provideMerge(testActivityLayer()),
        Layer.provide(
          Layer.mergeAll(KeyedLock.layer, FinishedStatuses.baseline)
        ),
        Layer.provide(
          makeMarkdown({
            readTicketParts: () =>
              Effect.succeed({
                data: {
                  id: "T-1",
                  title: "Fix auth",
                  status: ticketStatus("todo"),
                  type: TypeKey.make("bug"),
                  rank: "a0",
                  branch: null,
                  assignees: ["user-1"],
                  createdBy: "user-2",
                  createdAt: "2026-01-01T00:00:00.000Z",
                  updatedAt: "2026-01-02T00:00:00.000Z"
                },
                description: "# Fix auth\n",
                region: "<!-- pp:comments:start -->\n<!-- pp:comments:end -->"
              })
          })
        )
      )
    )
  )
)

it.effect(
  "TicketDocs preserves a comments region when creating a ticket",
  () => {
    let body: string | undefined

    return Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      yield* docs.create(project, {
        id: ticketId("T-2"),
        title: "Write tests",
        status: ticketStatus("todo"),
        type: TypeKey.make("chore"),
        priority: "med",
        rank: TicketRank.make("a0"),
        tags: [],
        branch: null,
        pr: null,
        prState: null,
        lastTransitionedPr: null,
        assignees: [],
        archivedAt: null,
        createdBy: "user-1",
        createdAt: isoDate("2026-02-01T10:00:00.000Z"),
        updatedBy: "user-1",
        updatedAt: isoDate("2026-02-01T10:00:00.000Z"),
        body: "# Write tests\n",
        commentsRegion: "<!-- pp:comments:start -->\n<!-- pp:comments:end -->"
      })

      expect(body).toBe(
        "# Write tests\n\n<!-- pp:comments:start -->\n<!-- pp:comments:end -->"
      )
    }).pipe(
      Effect.provide(
        TicketDocs.layer.pipe(
          Layer.provide(FakeTicketPublishing),
          Layer.provideMerge(testActivityLayer()),
          Layer.provide(
            Layer.mergeAll(KeyedLock.layer, FinishedStatuses.baseline)
          ),
          Layer.provide(
            makeMarkdown({
              createTicketFile: (
                _org,
                _slug,
                _id,
                _frontmatter,
                createdBody
              ) => {
                body = createdBody
                return Effect.void
              }
            })
          )
        )
      )
    )
  }
)

it.effect(
  "TicketDocs serializes typed ticket documents for disk writes",
  () => {
    let written: { id: string; content: string } | undefined

    return Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      yield* docs.restore(project, {
        id: ticketId("T-2"),
        title: "Write tests",
        status: ticketStatus("in_progress"),
        type: TypeKey.make("chore"),
        priority: "high",
        rank: TicketRank.make("a0"),
        tags: [tagName("backend")],
        branch: "chore/T-2-write-tests",
        pr: 42,
        prState: "open",
        lastTransitionedPr: null,
        assignees: ["user-1", "user-2"],
        archivedAt: null,
        createdBy: "user-1",
        createdAt: isoDate("2026-02-01T10:00:00.000Z"),
        updatedBy: "user-1",
        updatedAt: isoDate("2026-02-02T10:00:00.000Z"),
        body: "# Write tests\n",
        commentsRegion: "<!-- pp:comments:start -->\n<!-- pp:comments:end -->"
      })

      expect(written).toEqual({
        id: "T-2",
        content: markdownFileContent(
          {
            id: "T-2",
            title: "Write tests",
            status: ticketStatus("in_progress"),
            type: TypeKey.make("chore"),
            priority: "high",
            rank: "a0",
            tags: ["backend"],
            branches: [
              { branch: "chore/T-2-write-tests", pr: 42, prState: "open" }
            ],
            assignees: ["user-1", "user-2"],
            archivedAt: null,
            createdBy: "user-1",
            createdAt: "2026-02-01T10:00:00.000Z",
            updatedBy: "user-1",
            updatedAt: "2026-02-02T10:00:00.000Z"
          },
          ticketFileBody(
            "# Write tests\n",
            "<!-- pp:comments:start -->\n<!-- pp:comments:end -->"
          )
        )
      })
    }).pipe(
      Effect.provide(
        TicketDocs.layer.pipe(
          Layer.provide(FakeTicketPublishing),
          Layer.provideMerge(testActivityLayer()),
          Layer.provide(
            Layer.mergeAll(KeyedLock.layer, FinishedStatuses.baseline)
          ),
          Layer.provide(
            makeMarkdown({
              writeTicketFileRaw: (_org, _slug, id, content) => {
                written = { id, content }
                return Effect.void
              }
            })
          )
        )
      )
    )
  }
)

const partsOf = (raw: string) => {
  const { data, content } = parseMarkdownFile(raw)
  const { description, region } = splitDescriptionAndCommentsRegion(content)
  return { data, description, region }
}

it.effect(
  "TicketDocs keeps delayed publication inside the mutation lock",
  () => {
    let stored: {
      data: Record<string, unknown>
      description: string
      region: string
    } = {
      data: {
        id: "T-1",
        title: "Concurrent updates",
        status: "todo",
        type: TypeKey.make("chore"),
        priority: "med",
        rank: "a0",
        tags: [],
        branch: null,
        pr: null,
        prState: null,
        lastTransitionedPr: null,
        assignees: [],
        archivedAt: null,
        createdBy: "user-1",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z"
      },
      description: "# Before\n",
      region: ""
    }

    return Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      const published: string[] = []
      const firstEntered = yield* Deferred.make<void>()
      const releaseFirst = yield* Deferred.make<void>()

      const first = yield* docs
        .update(
          project,
          "T-1",
          (document) =>
            Effect.succeed({ ...document, body: "# Updated body\n" }),
          {
            onSaved: (document) =>
              Effect.gen(function* () {
                yield* Deferred.succeed(firstEntered, undefined)
                yield* Deferred.await(releaseFirst)
                published.push(document.body)
              })
          }
        )
        .pipe(Effect.forkChild)
      yield* Deferred.await(firstEntered)
      const second = yield* docs
        .update(
          project,
          "T-1",
          (document) =>
            Effect.succeed({
              ...document,
              body: "# Second update\n",
              commentsRegion: `${COMMENTS_START}\ncomment\n${COMMENTS_END}`
            }),
          {
            onSaved: (document) =>
              Effect.sync(() => {
                published.push(document.body)
              })
          }
        )
        .pipe(Effect.forkChild)

      yield* Effect.yieldNow
      expect(published).toEqual([])
      yield* Deferred.succeed(releaseFirst, undefined)
      yield* Fiber.join(first)
      yield* Fiber.join(second)

      const document = yield* docs.read("org", "project", "T-1")
      expect(document.body.trimEnd()).toBe("# Second update")
      expect(published).toEqual(["# Updated body\n", "# Second update\n"])
      expect(document.commentsRegion).toContain("comment")
    }).pipe(
      Effect.provide(
        TicketDocs.layer.pipe(
          Layer.provide(FakeTicketPublishing),
          Layer.provideMerge(testActivityLayer()),
          Layer.provide(
            Layer.mergeAll(KeyedLock.layer, FinishedStatuses.baseline)
          ),
          Layer.provide(
            makeMarkdown({
              readTicketParts: () => Effect.succeed(stored),
              writeTicketFileRaw: (_org, _slug, _id, raw) =>
                Effect.sync(() => {
                  stored = partsOf(raw)
                }),
              saveDescriptionSnapshot: () =>
                Effect.succeed(ContentHash.make("0".repeat(64)))
            })
          )
        )
      )
    )
  }
)

it.effect("GroupDocs reads missing optional fields as typed defaults", () =>
  Effect.gen(function* () {
    const docs = yield* GroupDocs.GroupDocs
    const document = yield* docs.read("org", "project", "G-1")

    expect(document).toMatchObject({
      id: "G-1",
      name: "Backlog",
      kind: "other",
      tickets: [],
      color: "#7c3aed",
      startsAt: null,
      endsAt: null,
      completedAt: null,
      createdBy: "user-1",
      body: "# Backlog\n"
    })
    expect(document.createdAt.toISOString()).toBe("2026-03-01T00:00:00.000Z")
    expect(document.updatedAt.toISOString()).toBe("2026-03-02T00:00:00.000Z")
  }).pipe(
    Effect.provide(
      GroupDocs.layer.pipe(
        Layer.provideMerge(testActivityLayer()),
        Layer.provide(
          makeMarkdown({
            readGroupFile: () =>
              Effect.succeed({
                data: {
                  id: "G-1",
                  name: "Backlog",
                  color: "#7c3aed",
                  createdBy: "user-1",
                  createdAt: "2026-03-01T00:00:00.000Z",
                  updatedAt: "2026-03-02T00:00:00.000Z"
                },
                body: "# Backlog\n"
              })
          })
        )
      )
    )
  )
)

it.effect(
  "GroupDocs writes a sprint without a ticket list and keeps its snapshot",
  () => {
    let written:
      | {
          id: string
          frontmatter: Record<string, unknown>
          body: string
        }
      | undefined

    return Effect.gen(function* () {
      const docs = yield* GroupDocs.GroupDocs
      yield* docs.writeIfExists("org", "project", "G-2", {
        id: groupId("G-2"),
        name: "Sprint 1",
        kind: "sprint",
        tickets: [ticketId("T-1"), ticketId("T-2")],
        color: groupColor("#10b981"),
        startsAt: isoDate("2026-04-01T00:00:00.000Z"),
        endsAt: isoDate("2026-04-14T00:00:00.000Z"),
        completedAt: isoDate("2026-04-14T00:00:00.000Z"),
        createdBy: "user-1",
        createdAt: isoDate("2026-03-30T00:00:00.000Z"),
        updatedAt: isoDate("2026-04-02T00:00:00.000Z"),
        snapshot: [
          {
            id: ticketId("T-1"),
            status: ticketStatus("done"),
            estimate: { unit: "points", value: 3 }
          },
          { id: ticketId("T-2"), status: ticketStatus("todo"), estimate: null }
        ],
        body: "# Sprint 1\n"
      })

      expect(written).toEqual({
        id: "G-2",
        frontmatter: {
          id: "G-2",
          name: "Sprint 1",
          kind: "sprint",
          color: "#10b981",
          startsAt: "2026-04-01T00:00:00.000Z",
          endsAt: "2026-04-14T00:00:00.000Z",
          completedAt: "2026-04-14T00:00:00.000Z",
          createdBy: "user-1",
          createdAt: "2026-03-30T00:00:00.000Z",
          updatedAt: "2026-04-02T00:00:00.000Z",
          snapshot: [
            { id: "T-1", status: "done", estimate: 3 },
            { id: "T-2", status: "todo" }
          ]
        },
        body: "# Sprint 1\n"
      })
    }).pipe(
      Effect.provide(
        GroupDocs.layer.pipe(
          Layer.provideMerge(testActivityLayer()),
          Layer.provide(
            makeMarkdown({
              readGroupFile: () =>
                Effect.succeed({
                  data: {
                    id: "G-2",
                    name: "Sprint 1",
                    color: "#10b981",
                    createdBy: "user-1",
                    createdAt: "2026-03-30T00:00:00.000Z",
                    updatedAt: "2026-03-30T00:00:00.000Z"
                  },
                  body: "# Sprint 1\n"
                }),
              writeGroupFileIfExists: (_org, _slug, id, frontmatter, body) => {
                written = { id, frontmatter, body }
                return Effect.void
              }
            })
          )
        )
      )
    )
  }
)

it.effect("ProjectDocs reads project frontmatter with typed defaults", () =>
  Effect.gen(function* () {
    const docs = yield* ProjectDocs.ProjectDocs
    const document = yield* docs.read("org", "project")

    expect(document).toMatchObject({
      org: "org",
      slug: "project",
      name: "Project",
      github: null,
      body: "# Project\n"
    })
    expect("members" in document).toBe(false)
    expect(document.createdAt.toISOString()).toBe("2026-05-01T00:00:00.000Z")
  }).pipe(
    Effect.provide(
      ProjectDocs.layer.pipe(
        Layer.provide(
          makeMarkdown({
            readProjectFile: () =>
              Effect.succeed({
                data: {
                  org: "org",
                  slug: "project",
                  name: "Project",
                  createdAt: "2026-05-01T00:00:00.000Z",
                  members: [{ username: "wouter", role: "owner" }]
                },
                body: "# Project\n"
              })
          })
        )
      )
    )
  )
)

it.effect(
  "ProjectDocs serializes typed project documents for disk writes",
  () => {
    let written:
      | {
          slug: string
          frontmatter: Record<string, unknown>
          body: string
        }
      | undefined

    return Effect.gen(function* () {
      const docs = yield* ProjectDocs.ProjectDocs
      yield* docs.write("org", "project", {
        org: "org",
        slug: "project",
        key: projectKey("FOO"),
        name: "Project",
        icon: "🚀",
        color: "#53a0ff",
        createdBy: "user-1",
        createdAt: isoDate("2026-05-02T00:00:00.000Z"),
        github: {
          repoId: "repo-1",
          repoOwner: "wouter",
          repoName: "project",
          defaultBaseBranch: null
        },
        githubRepos: [
          {
            repoId: "repo-1",
            repoOwner: "wouter",
            repoName: "project",
            defaultBaseBranch: null
          }
        ],
        estimation: "off",
        links: [],
        setup: {
          workflowReviewedAt: null,
          invitePeopleDismissedAt: null,
          connectGithubDismissedAt: null
        },
        body: "# Project\n"
      })

      expect(written).toEqual({
        slug: "project",
        frontmatter: {
          org: "org",
          slug: "project",
          key: "FOO",
          name: "Project",
          icon: "🚀",
          color: "#53a0ff",
          createdBy: "user-1",
          createdAt: "2026-05-02T00:00:00.000Z",
          github: {
            repoId: "repo-1",
            repoOwner: "wouter",
            repoName: "project",
            defaultBaseBranch: null
          },
          setup: {
            workflowReviewedAt: null,
            invitePeopleDismissedAt: null,
            connectGithubDismissedAt: null
          }
        },
        body: "# Project\n"
      })
    }).pipe(
      Effect.provide(
        ProjectDocs.layer.pipe(
          Layer.provide(
            makeMarkdown({
              readProjectFile: () => Effect.fail(new NotFound()),
              writeProjectFile: (_org, projectSlug, frontmatter, body) => {
                written = { slug: projectSlug, frontmatter, body }
                return Effect.void
              }
            })
          )
        )
      )
    )
  }
)
