import { it } from "@effect/vitest"
import { attachmentIndex } from "@pp/db/schema"
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_VIDEO_MAX_BYTES,
  CurrentUser,
  isAttachmentDeletable,
  OrgScope,
  ProjectScope,
  type OrgRole as Role
} from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { describe, expect } from "vitest"

import { databaseLayer } from "../../test/database"
import {
  accessLayer,
  orgScope,
  projectScope,
  testUser
} from "../access/testing"
import * as OrgStorage from "../storage/OrgStorage"
import * as S3Storage from "../storage/S3Storage"
import * as Attachments from "./Attachments"

const at = (iso: string) => DateTime.toDate(DateTime.makeUnsafe(iso))

describe("validateUploadRequest", () => {
  it("rejects svg", () => {
    expect(
      Attachments.validateUploadRequest({
        contentType: "image/svg+xml",
        byteSize: 1024
      })
    ).toEqual(
      Attachments.AttachmentValidationError.type({
        contentType: "image/svg+xml"
      })
    )
  })

  it("rejects a file over the cap", () => {
    expect(
      Attachments.validateUploadRequest({
        contentType: "image/png",
        byteSize: ATTACHMENT_MAX_BYTES + 1
      })
    ).toEqual(
      Attachments.AttachmentValidationError.size({
        maxBytes: ATTACHMENT_MAX_BYTES
      })
    )
  })

  it("gives video its own, larger cap", () => {
    expect(
      Attachments.validateUploadRequest({
        contentType: "video/mp4",
        byteSize: ATTACHMENT_VIDEO_MAX_BYTES
      })
    ).toBeNull()
    expect(
      Attachments.validateUploadRequest({
        contentType: "video/mp4",
        byteSize: ATTACHMENT_VIDEO_MAX_BYTES + 1
      })
    ).toEqual(
      Attachments.AttachmentValidationError.size({
        maxBytes: ATTACHMENT_VIDEO_MAX_BYTES
      })
    )
  })

  it("accepts a file exactly at the cap", () => {
    expect(
      Attachments.validateUploadRequest({
        contentType: "image/png",
        byteSize: ATTACHMENT_MAX_BYTES
      })
    ).toBeNull()
  })

  it("rejects a zero-byte file", () => {
    expect(
      Attachments.validateUploadRequest({
        contentType: "image/png",
        byteSize: 0
      })
    ).toEqual(
      Attachments.AttachmentValidationError.size({
        maxBytes: ATTACHMENT_MAX_BYTES
      })
    )
  })

  it("tolerates a content type with parameters", () => {
    expect(
      Attachments.validateUploadRequest({
        contentType: "image/png; charset=binary",
        byteSize: 10
      })
    ).toBeNull()
  })
})

describe("planReferences", () => {
  it("adds and drops in the same edit", () => {
    expect(
      Attachments.planReferences({
        referenced: new Set(["a", "b"]),
        existing: ["b", "c"]
      })
    ).toEqual({ toAdd: ["a"], toRemove: ["c"] })
  })
})

describe("planStatuses", () => {
  it("orphans an attachment only when its last reference goes", () => {
    expect(
      Attachments.planStatuses({
        rows: [{ id: "a", status: "live" }],
        referenceCounts: new Map([["a", 0]])
      })
    ).toEqual({ toLive: [], toOrphan: ["a"] })
  })

  it("does not orphan an attachment that another ticket still references", () => {
    expect(
      Attachments.planStatuses({
        rows: [{ id: "a", status: "live" }],
        referenceCounts: new Map([["a", 1]])
      })
    ).toEqual({ toLive: [], toOrphan: [] })
  })

  it("restores an orphaned attachment that a ticket references again", () => {
    expect(
      Attachments.planStatuses({
        rows: [{ id: "a", status: "orphaned" }],
        referenceCounts: new Map([["a", 1]])
      })
    ).toEqual({ toLive: ["a"], toOrphan: [] })
  })

  it("leaves a referenced pending row pending, so commit still gets to validate the object", () => {
    expect(
      Attachments.planStatuses({
        rows: [{ id: "a", status: "pending" }],
        referenceCounts: new Map([["a", 1]])
      })
    ).toEqual({ toLive: [], toOrphan: [] })
  })

  it("leaves an unreferenced pending row pending, since its upload may still land", () => {
    expect(
      Attachments.planStatuses({
        rows: [{ id: "a", status: "pending" }],
        referenceCounts: new Map([["a", 0]])
      })
    ).toEqual({ toLive: [], toOrphan: [] })
  })

  it("treats a missing count as no references", () => {
    expect(
      Attachments.planStatuses({
        rows: [{ id: "a", status: "live" }],
        referenceCounts: new Map()
      })
    ).toEqual({ toLive: [], toOrphan: ["a"] })
  })
})

describe("planReap", () => {
  const now = Date.UTC(2026, 8, 2)

  it("reaps a pending row past its ttl", () => {
    expect(
      Attachments.planReap({
        now,
        rows: [
          {
            id: "a",
            status: "pending",
            // @effect-diagnostics-next-line globalDate:off
            createdAt: new Date(now - 2 * 60 * 60 * 1000),
            orphanedAt: null
          }
        ]
      })
    ).toEqual(["a"])
  })

  it("spares a pending row inside its ttl", () => {
    expect(
      Attachments.planReap({
        now,
        rows: [
          {
            id: "a",
            status: "pending",
            // @effect-diagnostics-next-line globalDate:off
            createdAt: new Date(now - 60 * 1000),
            orphanedAt: null
          }
        ]
      })
    ).toEqual([])
  })

  it("reaps an orphaned row past the grace period", () => {
    expect(
      Attachments.planReap({
        now,
        rows: [
          {
            id: "a",
            status: "orphaned",
            // @effect-diagnostics-next-line globalDate:off
            createdAt: new Date(now - Attachments.ORPHAN_GRACE_MS * 2),
            // @effect-diagnostics-next-line globalDate:off
            orphanedAt: new Date(now - Attachments.ORPHAN_GRACE_MS - 1000)
          }
        ]
      })
    ).toEqual(["a"])
  })

  it("spares an orphaned row inside the grace period", () => {
    expect(
      Attachments.planReap({
        now,
        rows: [
          {
            id: "a",
            status: "orphaned",
            // @effect-diagnostics-next-line globalDate:off
            createdAt: new Date(now - Attachments.ORPHAN_GRACE_MS * 2),
            // @effect-diagnostics-next-line globalDate:off
            orphanedAt: new Date(now - 1000)
          }
        ]
      })
    ).toEqual([])
  })

  it("never reaps a live row", () => {
    expect(
      Attachments.planReap({
        now,
        rows: [
          {
            id: "a",
            status: "live",
            // @effect-diagnostics-next-line globalDate:off
            createdAt: new Date(now - Attachments.ORPHAN_GRACE_MS * 10),
            orphanedAt: null
          }
        ]
      })
    ).toEqual([])
  })

  it("spares an orphaned row with a null orphanedAt", () => {
    expect(
      Attachments.planReap({
        now,
        rows: [
          {
            id: "a",
            status: "orphaned",
            // @effect-diagnostics-next-line globalDate:off
            createdAt: new Date(now - Attachments.ORPHAN_GRACE_MS * 10),
            orphanedAt: null
          }
        ]
      })
    ).toEqual([])
  })
})

describe("isServableStatus", () => {
  it("serves an orphaned attachment, so undoing a removal shows the image again rather than a load error", () => {
    expect(Attachments.isServableStatus("orphaned")).toBe(true)
  })

  it("refuses a pending attachment, whose object may not exist yet", () => {
    expect(Attachments.isServableStatus("pending")).toBe(false)
  })
})

describe("isAttachmentDeletable", () => {
  it("refuses a pending attachment, whose upload may still be in flight", () => {
    expect(isAttachmentDeletable({ status: "pending" })).toBe(false)
  })
})

const servingRow = {
  id: "att-1",
  organizationId: "org-1",
  orgSlug: "acme",
  projectId: "project-1",
  ticketId: "T-1",
  objectKey: "orgs/acme/projects/apollo/tickets/T-1/att-1-shot.png",
  filename: "shot.png",
  contentType: "image/png",
  byteSize: 1024,
  status: "live" as const,
  uploadedBy: "user-2",
  createdAt: at("2026-09-02T10:00:00.000Z"),
  committedAt: at("2026-09-02T10:00:01.000Z"),
  orphanedAt: null
}

const attachmentValues = (
  input: Readonly<Partial<typeof attachmentIndex.$inferSelect>>
) => {
  const row = { ...servingRow, contentHash: null, ...input }
  return [
    row.id,
    row.organizationId,
    row.orgSlug,
    row.projectId,
    row.ticketId,
    row.objectKey,
    row.filename,
    row.contentType,
    row.byteSize,
    row.contentHash,
    row.status,
    row.uploadedBy,
    row.createdAt.toISOString(),
    row.committedAt?.toISOString() ?? null,
    row.orphanedAt?.toISOString() ?? null
  ]
}

const servingDb = databaseLayer(() =>
  Effect.succeed([[...attachmentValues(servingRow), "apollo"]])
)

const connection = {
  endpoint: "https://acct.r2.cloudflarestorage.com",
  bucket: "pp",
  region: "auto",
  keyPrefix: null,
  forcePathStyle: true,
  accessKeyId: "key",
  secretAccessKey: "secret"
}

const stubOrgStorage = Layer.mock(OrgStorage.OrgStorage, {
  requireConnection: () => Effect.succeed(connection)
})

const stubS3 = Layer.mock(S3Storage.S3Storage, {
  presignGet: () => Effect.succeed("https://signed.example/shot.png")
})

const stubAccess = (role: Role) =>
  accessLayer({
    org: orgScope(role, { orgSlug: "acme" }),
    projects:
      role === "owner" || role === "admin"
        ? [projectScope(role, null, { orgSlug: "acme", slug: "apollo" })]
        : []
  })

const servingLayer = (role: Role) =>
  Attachments.layer.pipe(
    Layer.provide(servingDb),
    Layer.provide(stubOrgStorage),
    Layer.provide(stubS3),
    Layer.provide(stubAccess(role))
  )

const resolveAs = (role: Role) =>
  Attachments.Attachments.pipe(
    Effect.flatMap((attachments) =>
      Effect.result(attachments.resolveForServing("acme", "att-1"))
    ),
    Effect.provide(servingLayer(role)),
    Effect.provideService(CurrentUser, testUser("user-1"))
  )

describe("resolveForServing beyond project membership", () => {
  it.effect(
    "serves an org owner who is not a member of the owning project, so the admin attachments browser can render thumbnails",
    () =>
      Effect.gen(function* () {
        const result = yield* resolveAs("owner")
        expect(result._tag).toBe("Success")
      })
  )

  it.effect(
    "hides it from a plain member who is not on the owning project",
    () =>
      Effect.gen(function* () {
        const result = yield* resolveAs("member")
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "NotFound" }
        })
      })
  )
})

const deletionHarness = (input: {
  readonly status: "pending" | "live" | "orphaned"
  readonly role: Role
  readonly imageSlot?: string
  readonly rowVanished?: boolean
  readonly sharers?: ReadonlyArray<{
    readonly id: string
    readonly objectKey: string
  }>
}) => {
  const deletedKeys: Array<string> = []
  const deletedRows: Array<string> = []
  const order: Array<string> = []
  const layer = Attachments.layer.pipe(
    Layer.provide(
      databaseLayer(({ sql }) =>
        Effect.sync(() => {
          if (sql.startsWith("delete")) {
            order.push("row")
            deletedRows.push(sql)
            return input.rowVanished === true ? [] : [[servingRow.id]]
          }
          if (sql.includes('from "project_image_reference"'))
            return input.imageSlot
              ? [["project-1", servingRow.id, input.imageSlot]]
              : []
          if (sql.startsWith('select "id"'))
            return (input.sharers ?? []).map((row) => [row.id])
          return [attachmentValues({ ...servingRow, status: input.status })]
        })
      )
    ),
    Layer.provide(stubOrgStorage),
    Layer.provide(
      Layer.mock(S3Storage.S3Storage, {
        deleteObject: (_, key) => {
          order.push("s3")
          deletedKeys.push(key)
          return Effect.void
        }
      })
    ),
    Layer.provide(stubAccess(input.role)),
    Layer.merge(Layer.succeed(OrgScope, orgScope(input.role)))
  )
  const run = Attachments.Attachments.pipe(
    Effect.flatMap((attachments) =>
      Effect.result(attachments.deleteForOrg("att-1"))
    ),
    Effect.provide(layer)
  )
  return { run, deletedKeys, deletedRows, order }
}

describe("deleteForOrg", () => {
  it.effect("deletes the object and the row for an orphaned attachment", () =>
    Effect.gen(function* () {
      const harness = deletionHarness({ status: "orphaned", role: "owner" })
      const result = yield* harness.run
      expect(result._tag).toBe("Success")
      expect(harness.deletedKeys).toEqual([servingRow.objectKey])
      expect(harness.deletedRows).toHaveLength(1)
    })
  )

  it.effect("refuses a pending attachment whose upload may still land", () =>
    Effect.gen(function* () {
      const harness = deletionHarness({ status: "pending", role: "owner" })
      const result = yield* harness.run
      expect(result._tag).toBe("Failure")
      expect(harness.deletedKeys).toEqual([])
    })
  )

  it.effect(
    "deletes the row before the object, so a row that changed state never loses its object",
    () =>
      Effect.gen(function* () {
        const harness = deletionHarness({ status: "orphaned", role: "owner" })
        yield* harness.run
        expect(harness.order).toEqual(["row", "s3"])
      })
  )

  it.effect(
    "leaves the object alone when the guarded delete matches nothing",
    () =>
      Effect.gen(function* () {
        const harness = deletionHarness({
          status: "orphaned",
          role: "owner",
          rowVanished: true
        })
        const result = yield* harness.run
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "Forbidden" }
        })
        expect(harness.deletedKeys).toEqual([])
      })
  )

  it.effect(
    "spares the object when a deduplicated row still points at it",
    () =>
      Effect.gen(function* () {
        const harness = deletionHarness({
          status: "orphaned",
          role: "owner",
          sharers: [{ id: "att-2", objectKey: servingRow.objectKey }]
        })
        const result = yield* harness.run
        expect(result._tag).toBe("Success")
        expect(harness.deletedRows).toHaveLength(1)
        expect(harness.deletedKeys).toEqual([])
      })
  )
})

const sqlOf = (sql: string | undefined) => sql ?? ""

const listHarness = (input: {
  readonly role: Role
  readonly rows?: ReadonlyArray<
    Readonly<Partial<typeof attachmentIndex.$inferSelect>>
  >
  readonly references?: ReadonlyArray<{
    readonly attachmentId: string
    readonly projectSlug: string
    readonly ticketId: string
  }>
}) => {
  const capture: {
    where?: string
    limit?: number
    offset?: number
  } = {}
  const rows = input.rows ?? []
  const layer = Attachments.layer.pipe(
    Layer.provide(
      databaseLayer(({ sql, params }) =>
        Effect.sync(() => {
          capture.where = sql
          if (sql.includes('from "attachment_reference"'))
            return (input.references ?? []).map((row) => [
              row.attachmentId,
              row.projectSlug,
              row.ticketId
            ])
          if (sql.startsWith("select count(")) return [[rows.length]]
          const limit = Array.from(sql.matchAll(/\blimit \$(\d+)/g)).at(-1)?.[1]
          const offset = Array.from(sql.matchAll(/\boffset \$(\d+)/g)).at(
            -1
          )?.[1]
          if (limit) capture.limit = Number(params[Number(limit) - 1])
          if (offset) capture.offset = Number(params[Number(offset) - 1])
          return rows.map((row) => {
            const values = attachmentValues(row)
            values.push("apollo")
            return values
          })
        })
      )
    ),
    Layer.provide(stubOrgStorage),
    Layer.provide(stubS3),
    Layer.provide(stubAccess(input.role)),
    Layer.merge(Layer.succeed(OrgScope, orgScope(input.role)))
  )
  return { capture, layer }
}

describe("listForOrg", () => {
  it.effect("scopes the query to the org", () =>
    Effect.gen(function* () {
      const { layer, capture } = listHarness({ role: "owner" })
      yield* Attachments.Attachments.pipe(
        Effect.flatMap((a) => a.listForOrg({})),
        Effect.provide(layer)
      )
      expect(sqlOf(capture.where)).toContain("organization_id")
    })
  )

  it.effect("offsets to the requested page", () =>
    Effect.gen(function* () {
      const { layer, capture } = listHarness({ role: "owner" })
      yield* Attachments.Attachments.pipe(
        Effect.flatMap((a) => a.listForOrg({ page: 3, limit: 25 })),
        Effect.provide(layer)
      )
      expect(capture.limit).toBe(25)
      expect(capture.offset).toBe(50)
    })
  )

  it.effect("lists every ticket that references an attachment", () =>
    Effect.gen(function* () {
      const { layer } = listHarness({
        role: "owner",
        rows: [servingRow],
        references: [
          {
            attachmentId: servingRow.id,
            projectSlug: "apollo",
            ticketId: "T-1"
          },
          {
            attachmentId: servingRow.id,
            projectSlug: "apollo",
            ticketId: "T-9"
          }
        ]
      })
      const page = yield* Attachments.Attachments.pipe(
        Effect.flatMap((a) => a.listForOrg({})),
        Effect.provide(layer)
      )
      expect(page.items[0]?.tickets).toEqual([
        { projectSlug: "apollo", ticketId: "T-1" },
        { projectSlug: "apollo", ticketId: "T-9" }
      ])
    })
  )
})

describe("attachmentPageOffset", () => {
  it("treats a missing page as the first", () => {
    expect(Attachments.attachmentPageOffset(undefined, 50)).toBe(0)
  })

  it("never offsets backwards", () => {
    expect(Attachments.attachmentPageOffset(0, 50)).toBe(0)
  })
})

describe("attachmentOpensInline", () => {
  it("plays a video in the page without proxying it", () => {
    const video = { contentType: "video/mp4", download: false }
    expect(Attachments.attachmentOpensInline(video)).toBe(true)
    expect(Attachments.attachmentServesInline(video)).toBe(false)
  })
})

describe("attachmentServesInline", () => {
  it("downloads a pdf rather than opening it in the page", () => {
    expect(
      Attachments.attachmentServesInline({
        contentType: "application/pdf",
        download: false
      })
    ).toBe(false)
  })

  it("downloads an image when the caller asked for a download", () => {
    expect(
      Attachments.attachmentServesInline({
        contentType: "image/png",
        download: true
      })
    ).toBe(false)
  })
})

describe("deriveAttachmentEtag", () => {
  it("qualifies the etag with the rung when serving a resized image", () => {
    expect(Attachments.deriveAttachmentEtag('"abc123"', 256)).toBe(
      '"abc123-w256"'
    )
  })
})

describe("planDedupe", () => {
  const row = (input: {
    id: string
    key: string
    hash: string | null
    size?: number
    at?: string
  }) => ({
    id: input.id,
    objectKey: input.key,
    contentHash: input.hash,
    byteSize: input.size ?? 100,
    createdAt: at(input.at ?? "2026-09-02T10:00:00.000Z")
  })

  it("repoints a later duplicate at the earliest copy's object", () => {
    expect(
      Attachments.planDedupe({
        rows: [
          row({
            id: "a",
            key: "k-a",
            hash: "h",
            at: "2026-09-01T00:00:00.000Z"
          }),
          row({
            id: "b",
            key: "k-b",
            hash: "h",
            at: "2026-09-02T00:00:00.000Z"
          })
        ]
      })
    ).toEqual([{ id: "b", fromKey: "k-b", toKey: "k-a" }])
  })

  it("never merges rows whose hashes differ", () => {
    expect(
      Attachments.planDedupe({
        rows: [
          row({ id: "a", key: "k-a", hash: "h1" }),
          row({ id: "b", key: "k-b", hash: "h2" })
        ]
      })
    ).toEqual([])
  })

  it("never merges a matching hash at a different size", () => {
    expect(
      Attachments.planDedupe({
        rows: [
          row({ id: "a", key: "k-a", hash: "h", size: 100 }),
          row({ id: "b", key: "k-b", hash: "h", size: 200 })
        ]
      })
    ).toEqual([])
  })

  it("skips rows whose hash is not known yet", () => {
    expect(
      Attachments.planDedupe({
        rows: [
          row({ id: "a", key: "k-a", hash: null }),
          row({ id: "b", key: "k-b", hash: null })
        ]
      })
    ).toEqual([])
  })

  it("leaves a duplicate that already shares the canonical object", () => {
    expect(
      Attachments.planDedupe({
        rows: [
          row({
            id: "a",
            key: "k-a",
            hash: "h",
            at: "2026-09-01T00:00:00.000Z"
          }),
          row({
            id: "b",
            key: "k-a",
            hash: "h",
            at: "2026-09-02T00:00:00.000Z"
          })
        ]
      })
    ).toEqual([])
  })

  it("collapses a whole group onto one object", () => {
    const plan = Attachments.planDedupe({
      rows: [
        row({ id: "a", key: "k-a", hash: "h", at: "2026-09-01T00:00:00.000Z" }),
        row({ id: "b", key: "k-b", hash: "h", at: "2026-09-02T00:00:00.000Z" }),
        row({ id: "c", key: "k-c", hash: "h", at: "2026-09-03T00:00:00.000Z" })
      ]
    })
    expect(plan.map((entry) => entry.id)).toEqual(["b", "c"])
    expect(plan.every((entry) => entry.toKey === "k-a")).toBe(true)
  })
})

describe("summarizeAttachments", () => {
  it("counts every row and its bytes when nothing is shared", () => {
    expect(
      Attachments.summarizeAttachments({
        rows: [
          { objectKey: "k-a", byteSize: 100, status: "live" },
          { objectKey: "k-b", byteSize: 200, status: "orphaned" }
        ]
      })
    ).toEqual({
      byStatus: [
        { status: "live", count: 1, bytes: 100 },
        { status: "orphaned", count: 1, bytes: 200 }
      ],
      count: 2,
      bytes: 300
    })
  })

  it("charges a deduplicated object's bytes once, not once per row", () => {
    const summary = Attachments.summarizeAttachments({
      rows: [
        { objectKey: "k", byteSize: 100, status: "live" },
        { objectKey: "k", byteSize: 100, status: "live" }
      ]
    })
    expect(summary.count).toBe(2)
    expect(summary.bytes).toBe(100)
  })

  it("charges a shared object to its live row rather than the orphaned one", () => {
    const summary = Attachments.summarizeAttachments({
      rows: [
        { objectKey: "k", byteSize: 100, status: "orphaned" },
        { objectKey: "k", byteSize: 100, status: "live" }
      ]
    })
    expect(summary.byStatus).toEqual([
      { status: "live", count: 1, bytes: 100 },
      { status: "orphaned", count: 1, bytes: 0 }
    ])
  })

  it("leaves pending bytes out of the headline, since the object may not exist", () => {
    const summary = Attachments.summarizeAttachments({
      rows: [
        { objectKey: "k-a", byteSize: 100, status: "live" },
        { objectKey: "k-b", byteSize: 900, status: "pending" }
      ]
    })
    expect(summary.count).toBe(1)
    expect(summary.bytes).toBe(100)
    expect(summary.byStatus).toContainEqual({
      status: "pending",
      count: 1,
      bytes: 900
    })
  })
})

describe("missingIds", () => {
  const resolvableHarness = (rows: ReadonlyArray<{ id: string }>) => {
    const capture: { where?: string } = {}
    return {
      capture,
      layer: Attachments.layer.pipe(
        Layer.provide(
          databaseLayer(({ sql }) =>
            Effect.sync(() => {
              capture.where = sql
              return rows.map((row) => [row.id])
            })
          )
        ),
        Layer.provide(stubOrgStorage),
        Layer.provide(stubS3),
        Layer.provide(stubAccess("owner"))
      )
    }
  }

  it.effect("names only the referenced ids that no longer resolve", () =>
    Effect.gen(function* () {
      const { layer } = resolvableHarness([{ id: "a" }, { id: "c" }])
      const ids = yield* Attachments.Attachments.pipe(
        Effect.flatMap((a) => a.missingIds("acme", ["a", "b", "c"])),
        Effect.provide(layer)
      )
      expect(ids).toEqual(["b"])
    })
  )

  it.effect("asks for nothing when the body references nothing", () =>
    Effect.gen(function* () {
      const { layer, capture } = resolvableHarness([])
      const ids = yield* Attachments.Attachments.pipe(
        Effect.flatMap((a) => a.missingIds("acme", [])),
        Effect.provide(layer)
      )
      expect(ids).toEqual([])
      expect(capture.where).toBeUndefined()
    })
  )
})

for (const imageSlot of ["banner", "icon"]) {
  it.effect(
    `protects attachments used by the project ${imageSlot} slot`,
    () => {
      const harness = deletionHarness({
        status: "live",
        role: "owner",
        imageSlot
      })
      return Effect.gen(function* () {
        const result = yield* harness.run
        expect(result._tag).toBe("Failure")
        expect(harness.deletedRows).toHaveLength(0)
        expect(harness.deletedKeys).toHaveLength(0)
      })
    }
  )
}

const prepareAs = (owner: Attachments.UploadOwner) =>
  Attachments.Attachments.pipe(
    Effect.flatMap((attachments) =>
      Effect.result(
        attachments.prepare(owner, {
          filename: "spec.pdf",
          contentType: "application/pdf",
          byteSize: 1024
        })
      )
    ),
    Effect.provide(
      Attachments.layer.pipe(
        Layer.provide(databaseLayer(() => Effect.succeed([]))),
        Layer.provide(stubOrgStorage),
        Layer.provide(
          Layer.mock(S3Storage.S3Storage, {
            presignPut: () => Effect.succeed("https://signed.example/put")
          })
        ),
        Layer.provide(stubAccess("member"))
      )
    ),
    Effect.provideService(ProjectScope, projectScope("member", "pm"))
  )

describe("prepare without a ticket", () => {
  it.effect("takes any allowed file for a ticket still being written", () =>
    Effect.gen(function* () {
      const result = yield* prepareAs(Attachments.UploadOwner.Draft())
      expect(result._tag).toBe("Success")
    })
  )

  it.effect("takes only raster images for a project image", () =>
    Effect.gen(function* () {
      const result = yield* prepareAs(Attachments.UploadOwner.ProjectImage())
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "AttachmentTypeRejected" }
      })
    })
  )
})
