import * as Effect from "effect/Effect"
import * as Registry from "effect/reactivity/AtomRegistry"

import { inboxEntries, inboxRequest } from "@/features/inbox/atoms/inbox"
import {
  projectLibraryFor,
  projectLibraryRequest
} from "@/features/library/atoms/library"
import { project, projectRequest } from "@/features/projects/atoms/projects"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import { fillTicketContent } from "@/features/tickets/atoms/ticketContentFill"

// Once the first page of entries is in, fills every entry's ticket in bulk
// (a request per project) and starts the project reads the ticket pane needs,
// so opening an entry is instant.
export const warmInbox = (registry: Registry.AtomRegistry, orgSlug: string) => {
  const entries = inboxEntries(inboxRequest(orgSlug))
  registry.mount(entries)()
  void Effect.runPromise(
    Registry.getResult(registry, entries).pipe(
      Effect.map((loaded) => {
        const byProject = Map.groupBy(
          loaded,
          (entry) => entry.ticket.projectSlug
        )
        for (const [slug, inProject] of byProject) {
          registry.mount(project(projectRequest(orgSlug, slug)))()
          registry.mount(statusesFor(statusesRequest(orgSlug, slug)))()
          registry.mount(
            projectLibraryFor(projectLibraryRequest(orgSlug, slug))
          )()
          fillTicketContent(
            registry,
            { orgSlug, slug },
            inProject.map((entry) => entry.ticket.id)
          )
        }
      }),
      Effect.ignore
    )
  )
}
