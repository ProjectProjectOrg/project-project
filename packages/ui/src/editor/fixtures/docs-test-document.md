# Docs: how project documentation works

Docs are the long-lived writing of a project: scope, decisions, onboarding and the things nobody should have to ask twice. Tickets say *what* to do next; docs say **why the project is shaped the way it is**. This page is the plan of record for the docs feature itself, tracked in [PP-20](mention:ticket/PP-20).

Owner: [Luuk](mention:user/06c7b052-e2df-4b39-abaf-5e727c9ec4b3). Last reviewed after the discussion in [PP-416](mention:comment/PP-416/c_01KCQ8Z3M4N5P6Q7R8S9T0V1W2).

## Goals

1. Every project has one place for its prose, starting with `docs/README.md`.
2. Docs and tickets link to each other, and each side shows what links to it.
3. People and agents edit the same doc at the same time without losing each other's work.
4. The docs folder stays plain markdown that is useful outside ProjectProject.

## Non-goals

- Databases, kanban views or anything else that turns a page into an app.
- File types other than markdown in the tree, for now.
- ~~Syncing with the repository's own `docs/` folder~~ (dropped, see [PP-423](mention:ticket/PP-423)).

## How it fits together

> Markdown holds what is portable and cheap; Postgres holds what is large, opaque or meaningless outside this instance.
>
> From `AGENTS.md`, and it applies to docs unchanged.

A doc is a file under `projects/<slug>/docs/`. Its frontmatter holds a short random id and a title, so renaming or moving it never breaks a mention:

```yaml
---
id: k3f9x2qa
title: How project documentation works
---
```

The index is rebuilt from the files, like the ticket index:

```sql
create table doc_index (
  project_id uuid not null references project (id) on delete cascade,
  doc_id text not null,
  path text not null,
  title text not null,
  updated_at timestamptz not null,
  primary key (project_id, doc_id)
);
```

While someone has a doc open, the server holds it as a Yjs room and writes it back to markdown when edits go quiet:

```ts
export type DocRoom = Readonly<{
  docId: DocId
  ydoc: Y.Doc
  writtenRevision: string
  peers: ReadonlySet<PeerId>
}>

const writeBack = (room: DocRoom) =>
  Effect.gen(function* () {
    const markdown = yield* toMarkdown(room.ydoc)
    if (hash(markdown) === room.writtenRevision) return
    yield* Docs.write(room.docId, markdown)
  })
```

### Who can do what

| Role            | Read | Edit | Move and delete | Restore history |
| :-------------- | :--: | :--: | :-------------: | --------------: |
| Project manager |  yes |  yes |       yes       |             yes |
| Developer       |  yes |  yes |       yes       |             yes |
| Tester          |  yes |  yes |        no       |              no |
| Client          |  yes |  no  |        no       |              no |

### Where things live

- `packages/server-core/src/docs/`
  - `Docs.ts` reads and writes files under the project's lock.
  - `DocIndex.ts` rebuilds `doc_index` and gives ids to files without one.
  - `DocRooms.ts` holds open rooms and writes them back.
- `apps/frontend/src/features/docs/`
  - `components/DocsSidebar.tsx` is the tree.
  - `components/DocPage.tsx` is the page with the editor.
- `packages/shared/src/docs/` holds the schemas and the API group.

## Decisions

### Nested pages instead of folders

A doc can have child docs. On disk, `auth.md` sits next to an `auth/` folder that holds its children. A page with children and no text of its own is what a folder used to be.

Considered and rejected:

- **Folders as their own kind.** Two concepts where one does the job, plus `.keep` files so empty folders survive git.
- **Ordering by a number in the filename.** It leaks into every link people share.

### Co-editing from day one

Two people refining the same spec is the normal case, not the edge case. Stale-save rejection would make the second person lose their edit or merge by hand, which is exactly when docs stop being written.

> **Note:** offline editing and several backend instances are out of scope. One instance holds every room.

### History from snapshots

Each write-back stores a snapshot in the same content-addressed store as ticket description history, with everyone who edited since the last snapshot as its authors. The panel tickets already have:

![History panel](/api/attachments/igne/01KCQ90A1B2C3D4E5F6G7H8J9K?w=1024)

## Design

The tree follows the Settings sidebar pattern. The current exploration is in Figma: [Docs sidebar and page](https://www.figma.com/design/AbCdEf1234567890XyZ/ProjectProject?node-id=1201-3344), and the motion study for presence cursors is in Paper: [Presence cursors](https://app.paper.design/file/01KCQ9ZZ7Y6X5W4V3T2S1R0Q9P).

The spec from the design review is attached: [docs-design-review.pdf](/api/attachments/igne/01KCQ91B2C3D4E5F6G7H8J9K0M?d=compact).

![The docs tree at phone width](https://projectproject.example/screens/docs-mobile.png "Phone width")

## Rollout

- [x] Storage, index and API ([PP-416](mention:ticket/PP-416))
- [x] Sidebar tree and editor ([PP-417](mention:ticket/PP-417))
- [ ] Co-editing spike ([PP-446](mention:ticket/PP-446))
  - [x] Write this test document
  - [ ] Round-trip every node type
  - [ ] Measure a 2,000-block document
- [ ] Mentions and backlinks ([PP-418](mention:ticket/PP-418))
- [ ] Search, cmd+k and agent tools ([PP-419](mention:ticket/PP-419))

<block type="context">

## Context

Wouter asked for "a docs tab where you get a filetree of markdown files, which can be referenced in the tickets and vice versa". Linear shipped Linear Documents on 2026-12-03 with nested pages, real-time editing and agent edits in the history, which sets the bar.

</block>

<block type="acceptance-criteria">

## Acceptance criteria

- [ ] Members can write and organise a project's docs, and two of them can edit one doc at once.
- [ ] Tickets and docs mention each other, and each shows what links to it.
- [ ] Every change to a doc is in its history and can be restored.

</block>

<block type="definition-of-done" sync>

## Definition of done

- [ ] Reviewed and merged
- [ ] Tests cover the change
- [ ] Docs updated where behaviour changed
- [ ] Verified in the target environment

</block>

## Open questions

1. Do docs get named blocks like tickets, or only plain markdown?
   - Blocks give specs a shape agents can read.
   - Plain markdown keeps docs portable.
2. Should a doc's history show agent edits apart from people's?
3. What does `/docs` show in a project with no README yet?

---

Questions go in [PP-20](mention:ticket/PP-20), or ask in `#project-project`. Links outside the app work too: https://linear.app/changelog/2026-12-03-linear-documents and [team@projectproject.example](mailto:team@projectproject.example).
