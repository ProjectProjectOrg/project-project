import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import * as Config from "effect/Config"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import { describe, expect } from "vitest"

import { contentHash } from "./fileContent"
import * as Markdown from "./Markdown"

const TestLayer = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const tmpRoot = yield* fs.makeTempDirectoryScoped({
      prefix: "projectproject-md-"
    })
    return Markdown.layer.pipe(
      Layer.provideMerge(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({ PROJECTS_DIR: tmpRoot })
        )
      )
    )
  })
).pipe(Layer.provideMerge(Layer.merge(BunServices.layer, BunCrypto.layer)))

const projectFrontmatter = (slug: string) => ({
  org: "acme",
  slug,
  key: "T",
  name: slug,
  createdBy: "user-1",
  createdAt: "2026-05-19T00:00:00.000Z",
  members: []
})

const ticketFrontmatter = (id: string) => ({
  id,
  title: id,
  status: "todo",
  type: "other",
  priority: "med",
  tags: [],
  branch: null,
  pr: null,
  lastTransitionedPr: null,
  assignees: [],
  createdBy: "user-1",
  createdAt: "2026-05-19T00:00:00.000Z",
  updatedAt: "2026-05-19T00:00:00.000Z"
})

describe("Markdown tickets (real fs)", () => {
  it.effect(
    "returns MarkdownError for rejected project, ticket, and group files",
    () =>
      Effect.gen(function* () {
        const md = yield* Markdown.Markdown
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const project = md.projectDir("acme", "foo")
        const files = [
          {
            file: path.join(project, "project.md"),
            read: md.readProjectFile("acme", "foo")
          },
          {
            file: path.join(project, "tickets", "T-1.md"),
            read: md.readTicketFile("acme", "foo", "T-1")
          },
          {
            file: path.join(project, "groups", "G-1.md"),
            read: md.readGroupFile("acme", "foo", "G-1")
          }
        ]

        for (const { file, read } of files) {
          yield* fs.makeDirectory(path.dirname(file), { recursive: true })
          for (const raw of [
            "---js\n({ example: true })\n---\nBody\n",
            "---\nexample: [unclosed\n---\nBody\n"
          ]) {
            yield* fs.writeFileString(file, raw)
            const error = yield* read.pipe(Effect.flip)
            expect(error).toMatchObject({
              _tag: "MarkdownError",
              message: `parse failed: ${file}`,
              cause: expect.any(Error)
            })
          }
        }
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect("round-trips frontmatter-looking ticket bodies as text", () =>
    Effect.gen(function* () {
      const md = yield* Markdown.Markdown
      const body = "---js\nthrow new Error('executed')\n---\nExample\n"

      yield* md.createTicketFile(
        "acme",
        "foo",
        "T-1",
        ticketFrontmatter("T-1"),
        body
      )
      expect(yield* md.readTicketFile("acme", "foo", "T-1")).toEqual({
        data: ticketFrontmatter("T-1"),
        body
      })
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("keeps the original ticket when exclusive creation collides", () =>
    Effect.gen(function* () {
      const md = yield* Markdown.Markdown
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* Config.String("PROJECTS_DIR")

      yield* md.createTicketFile(
        "acme",
        "foo",
        "T-1",
        ticketFrontmatter("T-1"),
        "# Original\n"
      )
      const error = yield* md
        .createTicketFile(
          "acme",
          "foo",
          "T-1",
          ticketFrontmatter("T-1"),
          "# Replacement\n"
        )
        .pipe(Effect.flip)
      const file = path.join(
        root,
        "orgs",
        "acme",
        "projects",
        "foo",
        "tickets",
        "T-1.md"
      )
      const entries = yield* fs.readDirectory(path.dirname(file))

      expect(error._tag).toBe("TicketIdTaken")
      expect(yield* fs.readFileString(file, "utf8")).toContain("# Original")
      expect(entries).toEqual(["T-1.md"])
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "atomically replaces a ticket without leaving temporary files",
    () =>
      Effect.gen(function* () {
        const md = yield* Markdown.Markdown
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const root = yield* Config.String("PROJECTS_DIR")

        yield* md.createTicketFile(
          "acme",
          "foo",
          "T-1",
          ticketFrontmatter("T-1"),
          "# Before\n"
        )
        yield* md.writeTicketFile(
          "acme",
          "foo",
          "T-1",
          { ...ticketFrontmatter("T-1"), title: "After" },
          "# After\n"
        )
        const file = path.join(
          root,
          "orgs",
          "acme",
          "projects",
          "foo",
          "tickets",
          "T-1.md"
        )
        const entries = yield* fs.readDirectory(path.dirname(file))

        expect(yield* fs.readFileString(file, "utf8")).toContain("# After")
        expect(entries).toEqual(["T-1.md"])
      }).pipe(Effect.provide(TestLayer))
  )
})

describe("Markdown deletion (real fs)", () => {
  it.effect(
    "removeTicketFile removes the file and listTicketIds reflects it",
    () =>
      Effect.gen(function* () {
        const md = yield* Markdown.Markdown
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const root = yield* Config.String("PROJECTS_DIR")

        yield* md.createTicketFile(
          "acme",
          "foo",
          "T-1",
          ticketFrontmatter("T-1"),
          "# T-1 body\n"
        )
        expect(yield* md.listTicketIds("acme", "foo")).toEqual(["T-1"])

        const filePath = path.join(
          root,
          "orgs",
          "acme",
          "projects",
          "foo",
          "tickets",
          "T-1.md"
        )
        expect(yield* fs.exists(filePath)).toBe(true)

        yield* md.removeTicketFile("acme", "foo", "T-1")
        expect(yield* fs.exists(filePath)).toBe(false)
        expect(yield* md.listTicketIds("acme", "foo")).toEqual([])
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "removeProjectDir removes the entire project tree including tickets",
    () =>
      Effect.gen(function* () {
        const md = yield* Markdown.Markdown
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const root = yield* Config.String("PROJECTS_DIR")

        yield* md.writeProjectFile(
          "acme",
          "foo",
          projectFrontmatter("foo"),
          "# Foo\n"
        )
        yield* md.createTicketFile(
          "acme",
          "foo",
          "T-1",
          ticketFrontmatter("T-1"),
          "# T-1\n"
        )
        yield* md.createTicketFile(
          "acme",
          "foo",
          "T-2",
          ticketFrontmatter("T-2"),
          "# T-2 with notes\n"
        )

        const dir = path.join(root, "orgs", "acme", "projects", "foo")
        expect(yield* fs.exists(dir)).toBe(true)

        yield* md.removeProjectDir("acme", "foo")
        expect(yield* fs.exists(dir)).toBe(false)
        expect(yield* md.listTicketIds("acme", "foo")).toEqual([])
      }).pipe(Effect.provide(TestLayer))
  )
})

describe("Markdown parsed-file cache (real fs)", () => {
  it.effect(
    "returns the same parsed project, group and library files while they are unchanged",
    () =>
      Effect.gen(function* () {
        const md = yield* Markdown.Markdown
        yield* md.writeProjectFile(
          "acme",
          "foo",
          projectFrontmatter("foo"),
          "# Foo\n"
        )
        yield* md.createGroupFile("acme", "foo", "G-1", { name: "One" }, "")
        yield* md.writeLibraryFile(
          "acme",
          "foo",
          "blocks",
          "notes",
          "---\nname: Notes\n---\nBody\n"
        )

        expect(yield* md.readProjectFile("acme", "foo")).toBe(
          yield* md.readProjectFile("acme", "foo")
        )
        expect(yield* md.readGroupFile("acme", "foo", "G-1")).toBe(
          yield* md.readGroupFile("acme", "foo", "G-1")
        )
        const [library] = yield* md.listLibraryFiles("acme", "foo", "blocks")
        const [again] = yield* md.listLibraryFiles("acme", "foo", "blocks")
        expect(again).toBe(library)
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "serves a write made through Markdown even when size and mtime match the cached read",
    () =>
      Effect.gen(function* () {
        const md = yield* Markdown.Markdown
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const file = path.join(md.projectDir("acme", "foo"), "project.md")
        const mtime = 1_767_225_600

        yield* md.writeProjectFile(
          "acme",
          "foo",
          projectFrontmatter("foo"),
          "A"
        )
        yield* fs.utimes(file, mtime, mtime)
        expect((yield* md.readProjectFile("acme", "foo")).body).toBe("A\n")

        yield* md.writeProjectFile(
          "acme",
          "foo",
          projectFrontmatter("foo"),
          "B"
        )
        yield* fs.utimes(file, mtime, mtime)
        expect((yield* md.readProjectFile("acme", "foo")).body).toBe("B\n")
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect("picks up an edit made on disk outside Markdown", () =>
    Effect.gen(function* () {
      const md = yield* Markdown.Markdown
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const file = path.join(md.projectDir("acme", "foo"), "groups", "G-1.md")

      yield* md.createGroupFile("acme", "foo", "G-1", { name: "One" }, "A")
      yield* fs.utimes(file, 1_000, 1_000)
      expect((yield* md.readGroupFile("acme", "foo", "G-1")).body).toBe("A\n")

      yield* fs.writeFileString(file, "---\nname: Two\n---\nB\n")
      yield* fs.utimes(file, 2_000, 2_000)
      expect(yield* md.readGroupFile("acme", "foo", "G-1")).toEqual({
        data: { name: "Two" },
        body: "B\n"
      })
    }).pipe(Effect.provide(TestLayer))
  )
})

describe("Markdown description snapshots (real fs)", () => {
  it.effect(
    "stores a trimmed description once under its content hash and reads it back",
    () =>
      Effect.gen(function* () {
        const md = yield* Markdown.Markdown
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path

        const hash = yield* md.saveDescriptionSnapshot(
          "acme",
          "foo",
          "\n# Plan\n\nShip it\n\n"
        )
        const again = yield* md.saveDescriptionSnapshot(
          "acme",
          "foo",
          "# Plan\n\nShip it"
        )
        const history = path.join(md.projectDir("acme", "foo"), "history")

        expect(again).toBe(hash)
        expect(hash).toBe(contentHash("# Plan\n\nShip it"))
        expect(yield* md.readDescriptionSnapshot("acme", "foo", hash)).toBe(
          "# Plan\n\nShip it"
        )
        expect(yield* fs.readDirectory(history)).toEqual([`${hash}.md`])
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect("never resolves a hash outside the project's history", () =>
    Effect.gen(function* () {
      const md = yield* Markdown.Markdown
      yield* md.writeProjectFile("acme", "foo", projectFrontmatter("foo"), "")

      const error = yield* md
        .readDescriptionSnapshot("acme", "foo", "../project")
        .pipe(Effect.flip)
      const existing = yield* md.existingDescriptionSnapshots("acme", "foo", [
        "../project"
      ])

      expect(error._tag).toBe("MarkdownError")
      expect([...existing]).toEqual([])
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "copies the snapshots that exist into another project and skips missing ones",
    () =>
      Effect.gen(function* () {
        const md = yield* Markdown.Markdown
        const kept = yield* md.saveDescriptionSnapshot("acme", "foo", "Kept")
        const missing = contentHash("Never saved")

        yield* md.copyDescriptionSnapshots("acme", "foo", "acme", "bar", [
          kept,
          missing
        ])

        expect(yield* md.readDescriptionSnapshot("acme", "bar", kept)).toBe(
          "Kept"
        )
        expect([
          ...(yield* md.existingDescriptionSnapshots("acme", "bar", [
            kept,
            missing
          ]))
        ]).toEqual([kept])
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "rewrites copied snapshots under their new hashes and repairs mismatched snapshot content",
    () =>
      Effect.gen(function* () {
        const md = yield* Markdown.Markdown
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const original = yield* md.saveDescriptionSnapshot(
          "acme",
          "foo",
          "See [T-2](mention:ticket/T-2)"
        )
        const mapped = yield* md.copyDescriptionSnapshots(
          "acme",
          "foo",
          "acme",
          "bar",
          [original],
          (body) => body.replace("mention:ticket/T-2", "mention:ticket/foo/T-2")
        )
        const expected = contentHash("See [T-2](mention:ticket/foo/T-2)")
        expect(mapped.get(original)).toBe(expected)
        expect(yield* md.readDescriptionSnapshot("acme", "bar", expected)).toBe(
          "See [T-2](mention:ticket/foo/T-2)"
        )
        const file = path.join(
          md.projectDir("acme", "bar"),
          "history",
          `${expected}.md`
        )
        yield* fs.writeFileString(file, "CORRUPTED")
        yield* md.saveDescriptionSnapshot(
          "acme",
          "bar",
          "See [T-2](mention:ticket/foo/T-2)"
        )
        expect(yield* md.readDescriptionSnapshot("acme", "bar", expected)).toBe(
          "See [T-2](mention:ticket/foo/T-2)"
        )
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "preserves leading indentation, skips oversized snapshots, and removes obsolete ones",
    () =>
      Effect.gen(function* () {
        const md = yield* Markdown.Markdown
        const indented = "\n\n    first\n    second\n\n"
        const hash = yield* md.saveDescriptionSnapshot("acme", "foo", indented)
        expect(yield* md.readDescriptionSnapshot("acme", "foo", hash)).toBe(
          "    first\n    second"
        )
        const huge = "x".repeat(600 * 1024)
        const hugeHash = yield* md.saveDescriptionSnapshot("acme", "foo", huge)
        expect([
          ...(yield* md.existingDescriptionSnapshots("acme", "foo", [
            hash,
            hugeHash
          ]))
        ]).toEqual([hash])
        yield* md.removeDescriptionSnapshots("acme", "foo", [hash])
        expect([
          ...(yield* md.existingDescriptionSnapshots("acme", "foo", [hash]))
        ]).toEqual([])
      }).pipe(Effect.provide(TestLayer))
  )
})
