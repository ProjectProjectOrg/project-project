import { layer } from "@effect/vitest"
import * as Effect from "effect/Effect"
import { describe, expect } from "vitest"

import { MigratedDatabase, migratedDatabase } from "./migrationFixture"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

const docSpacesMigration = "20261229093655_doc_spaces"

const web = "00000000-0000-0000-0000-000000000001"
const copy = "00000000-0000-0000-0000-000000000002"

const fixture = `
INSERT INTO "user" (id, name, email) VALUES ('u1', 'U', 'u@example.test');
INSERT INTO "organization" (id, name, slug, created_at) VALUES ('o1', 'IGNE', 'igne', now());
INSERT INTO "member" (id, organization_id, user_id, role, created_at) VALUES ('m1', 'o1', 'u1', 'member', now());
INSERT INTO "project_index" (id, slug, organization_id, key, name, icon, color, created_by, created_at) VALUES
  ('${web}', 'web', 'o1', 'WEB', 'Web', 'x', '#000000', 'u1', '2026-01-01'),
  ('${copy}', 'copy', 'o1', 'COPY', 'Copy', 'x', '#000000', 'u1', '2026-02-01');
INSERT INTO "doc_index" (project_id, doc_id, parent_id, title, path) VALUES
  ('${web}', 'handbook', null, 'Handbook', 'handbook'),
  ('${copy}', 'handbook', null, 'Handbook', 'handbook'),
  ('${copy}', 'subpage1', 'handbook', 'Sub', 'handbook/sub');
INSERT INTO "doc_room" (project_id, doc_id, state, incarnation, seed_contract, version, file_hash) VALUES
  ('${web}', 'handbook', 'a', 'web-room', 1, 1, 'h'),
  ('${copy}', 'handbook', 'b', 'copy-room', 1, 1, 'h');
INSERT INTO "doc_room_record" (project_id, doc_id, user_id, text, state) VALUES ('${copy}', 'handbook', 'u1', 'draft', 'b');
INSERT INTO "attachment_index" (id, organization_id, org_slug, project_id, object_key, filename, content_type, byte_size, status, uploaded_by) VALUES
  ('a1', 'o1', 'igne', '${copy}', 'k1', 'a.png', 'image/png', 1, 'live', 'u1');
INSERT INTO "attachment_reference" (attachment_id, project_id, holder_kind, holder_id) VALUES ('a1', '${copy}', 'doc', 'handbook');
INSERT INTO "sidebar_pin" (user_id, organization_id, project_id, kind, ref, order_key) VALUES ('u1', 'o1', '${copy}', 'doc', 'handbook', 'a0');
`

describe.skipIf(!databaseUrl)("doc spaces migration", () => {
  layer(migratedDatabase(databaseUrl, docSpacesMigration, fixture), {
    timeout: "60 seconds"
  })((it) => {
    it.effect(
      "gives a doc whose id another project already had a fresh id, and keeps everything attached to it",
      () =>
        Effect.gen(function* () {
          const database = yield* MigratedDatabase
          const docs = yield* database.rows(
            `SELECT p.slug, d.path, d.doc_id, d.parent_id, d.organization_id FROM doc_index d
             JOIN doc_space s ON s.id = d.space_id AND s.kind = 'project'
             JOIN project_index p ON p.id = s.project_id ORDER BY p.slug DESC, d.path`
          )
          const fresh = docs[1]?.doc_id
          expect(fresh).toMatch(/^[a-z0-9]{8}$/)
          expect(fresh).not.toBe("handbook")
          expect(docs).toStrictEqual([
            {
              slug: "web",
              path: "handbook",
              doc_id: "handbook",
              parent_id: null,
              organization_id: "o1"
            },
            {
              slug: "copy",
              path: "handbook",
              doc_id: fresh,
              parent_id: null,
              organization_id: "o1"
            },
            {
              slug: "copy",
              path: "handbook/sub",
              doc_id: "subpage1",
              parent_id: fresh,
              organization_id: "o1"
            }
          ])
          expect(
            yield* database.rows(
              `SELECT 'copy-room' AS holder, doc_id AS id FROM doc_room WHERE incarnation = 'copy-room'
               UNION ALL SELECT 'web-room', doc_id FROM doc_room WHERE incarnation = 'web-room'
               UNION ALL SELECT 'record', doc_id FROM doc_room_record
               UNION ALL SELECT 'attachment', holder_id FROM attachment_reference WHERE organization_id = 'o1'
               UNION ALL SELECT 'pin', ref FROM sidebar_pin`
            )
          ).toStrictEqual([
            { holder: "copy-room", id: fresh },
            { holder: "web-room", id: "handbook" },
            { holder: "record", id: fresh },
            { holder: "attachment", id: fresh },
            { holder: "pin", id: fresh }
          ])
        })
    )
  })
})
