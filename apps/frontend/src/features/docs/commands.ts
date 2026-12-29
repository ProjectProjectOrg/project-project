import { ProjectPolicy } from "@pp/access/policies"
import { Plus } from "@pp/ui/icons"

import {
  Command,
  type CommandContext
} from "@/features/command-menu/lib/commands"
import { createUntitledDoc } from "@/features/docs/lib/createUntitledDoc"
import { newDocSpace } from "@/features/docs/lib/newDocSpace"
import { m } from "@/paraglide/messages"

const canWriteInProject = ({ projectActor }: CommandContext) =>
  projectActor !== null && ProjectPolicy.canWriteDocs(projectActor)

export const docCommands: ReadonlyArray<Command> = [
  Command.run({
    id: "doc.create",
    group: "create",
    label: m.project_docs_command_create,
    icon: Plus,
    tool: "create_doc",
    keywords: ["new", "add", "page", "documentation", "wiki"],
    when: (context) =>
      canWriteInProject(context) ||
      context.orgActor.permissions.can({ docs: ["write"] }),
    run: (context, env) => {
      const { orgSlug } = context
      const project = canWriteInProject(context) ? context.projectSlug : null
      env.close()
      void createUntitledDoc(
        env.registry,
        {
          orgSlug,
          space:
            project === null
              ? newDocSpace(env.registry, orgSlug, window.location.pathname)
              : { kind: "project", projectSlug: project },
          parentId: null,
          project
        },
        env.navigate
      )
    }
  })
]
