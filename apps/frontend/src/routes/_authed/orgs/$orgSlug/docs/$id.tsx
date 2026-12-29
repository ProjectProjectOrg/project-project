import { DocId } from "@pp/shared"
import { createFileRoute, redirect } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import { DocPage } from "@/features/docs/components/DocPage"
import { docLink } from "@/features/docs/lib/docLink"
import { projectOf } from "@/features/docs/lib/docSpaces"
import { loadDoc } from "@/features/docs/lib/loadDoc"
import { m } from "@/paraglide/messages"

const decodeDocId = Schema.decodeUnknownSync(DocId)

const DocSearch = Schema.Struct({ project: Schema.optional(Schema.String) })

export const Route = createFileRoute("/_authed/orgs/$orgSlug/docs/$id")({
  component: DocPage,
  validateSearch: Schema.toStandardSchemaV1(DocSearch),
  loaderDeps: ({ search }) => ({ project: search.project ?? null }),
  // Links preload on hover, and a preload is reused for 30 seconds: the room
  // snapshot is fetched again when the page opens, as fresh as the visit.
  preloadStaleTime: 0,
  loader: async ({
    context: { registry },
    params: { orgSlug, id: rawId },
    deps: { project },
    location,
    abortController
  }) => {
    const id = decodeDocId(rawId)
    const { doc, room } = await loadDoc(
      registry,
      orgSlug,
      id,
      abortController.signal
    )
    if (project !== null && doc !== null && projectOf(doc.space) !== project)
      throw redirect({
        ...docLink(orgSlug, id, null),
        hash: location.hash,
        replace: true
      })
    const trail =
      project === null
        ? [
            Crumb.org({ orgSlug, to: `/orgs/${orgSlug}` }),
            Crumb.static({
              label: m.project_docs_title(),
              to: "/orgs/$orgSlug/docs",
              params: { orgSlug }
            })
          ]
        : [
            Crumb.static({
              label: m.chrome_sidebar_projects(),
              to: "/orgs/$orgSlug/projects",
              params: { orgSlug }
            }),
            Crumb.project({
              orgSlug,
              slug: project,
              to: `/orgs/${orgSlug}/projects/${project}`
            })
          ]
    return {
      room,
      space: doc?.space ?? null,
      crumb: [
        ...trail,
        Crumb.docSpace({ orgSlug, project, id }),
        Crumb.doc({ orgSlug, project, id })
      ]
    }
  }
})
