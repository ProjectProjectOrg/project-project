import { layer } from "@effect/vitest"
import * as Effect from "effect/Effect"
import { describe, expect } from "vitest"

import { MigratedDatabase, migratedDatabase } from "./migrationFixture"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

const attachmentHoldersMigration = "20261221130632_attachment_holders"

const project = "00000000-0000-0000-0000-000000000001"

const fixture = `
INSERT INTO "user" (id, name, email) VALUES ('u1', 'U', 'u@example.test');
INSERT INTO "organization" (id, name, slug, created_at) VALUES ('o1', 'IGNE', 'igne', now());
INSERT INTO "project_index" (id, slug, organization_id, key, name, icon, color, created_by) VALUES
  ('${project}', 'web', 'o1', 'WEB', 'Web', 'x', '#000000', 'u1');
INSERT INTO "attachment_index" (id, organization_id, org_slug, project_id, ticket_id, object_key, filename, content_type, byte_size, status, uploaded_by) VALUES
  ('a1', 'o1', 'igne', '${project}', 'WEB-1', 'k1', 'a.png', 'image/png', 1, 'live', 'u1'),
  ('a2', 'o1', 'igne', '${project}', null, 'k2', 'b.png', 'image/png', 1, 'live', 'u1');
INSERT INTO "attachment_reference" (attachment_id, project_id, ticket_id) VALUES ('a1', '${project}', 'WEB-1');
INSERT INTO "project_image_reference" (project_id, attachment_id, slot) VALUES ('${project}', 'a2', 'banner');
`

describe.skipIf(!databaseUrl)("attachment holders migration", () => {
  layer(migratedDatabase(databaseUrl, attachmentHoldersMigration, fixture), {
    timeout: "60 seconds"
  })((it) => {
    it.effect(
      "carries ticket and project image references into one table",
      () =>
        Effect.gen(function* () {
          const database = yield* MigratedDatabase
          expect(
            yield* database.rows(
              `SELECT attachment_id, holder_kind, holder_id FROM "attachment_reference" ORDER BY attachment_id`
            )
          ).toStrictEqual([
            { attachment_id: "a1", holder_kind: "ticket", holder_id: "WEB-1" },
            {
              attachment_id: "a2",
              holder_kind: "project_image",
              holder_id: "banner"
            }
          ])
        })
    )
  })
})
