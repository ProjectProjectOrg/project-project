import { ProjectPolicy } from "@pp/access/policies"
import { FilePlus2 } from "@pp/ui/icons"

import { Command } from "@/features/command-menu/lib/commands"
import { createUntitledDoc } from "@/features/docs/lib/createUntitledDoc"
import { m } from "@/paraglide/messages"

export const docCommands: ReadonlyArray<Command> = [
  Command.run({
    id: "doc.create",
    group: "create",
    label: m.project_docs_command_create,
    icon: FilePlus2,
    tool: "create_doc",
    keywords: ["new", "add", "page", "documentation", "wiki"],
    when: ({ projectSlug, projectActor }) =>
      projectSlug !== null &&
      projectActor !== null &&
      ProjectPolicy.canWriteDocs(projectActor),
    run: ({ orgSlug, projectSlug }, env) => {
      if (projectSlug === null) return
      env.close()
      void createUntitledDoc(
        env.registry,
        { orgSlug, slug: projectSlug, parentId: null },
        env.navigate
      )
    }
  })
]
