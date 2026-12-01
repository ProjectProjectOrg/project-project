import * as Effect from "effect/Effect"
import * as Registry from "effect/reactivity/AtomRegistry"

import { inboxEntries, inboxRequest } from "@/features/inbox/atoms/inbox"
import { mountProject } from "@/features/projects/lib/mountProject"
import { fillTicketContent } from "@/features/tickets/atoms/ticketContentFill"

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
          mountProject(registry, orgSlug, slug)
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
