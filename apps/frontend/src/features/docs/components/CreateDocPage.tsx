import { useAtomSet, useAtomValue } from "@effect/atom-react"
import type { DocId } from "@pp/shared"
import { FilePlus2 } from "@pp/ui/icons"
import * as Exit from "effect/Exit"
import { useState } from "react"

import { CommandFrame } from "@/features/command-menu/components/CommandFrame"
import type { CommandPageProps } from "@/features/command-menu/lib/commandPages"
import { createDoc, docsRequest } from "@/features/docs/atoms/docs"
import { newDocRequest } from "@/features/docs/atoms/newDoc"
import { docPathIn } from "@/features/docs/lib/docTree"
import { pendingDocId } from "@/features/docs/lib/pendingDocId"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"

export function CreateDocPage({
  context,
  chip,
  onBack,
  env
}: CommandPageProps) {
  const request = useAtomValue(newDocRequest)
  const slug = request?.slug ?? context.projectSlug
  const orgSlug = request?.orgSlug ?? context.orgSlug
  const folder = request?.folder ?? null
  return slug === null ? null : (
    <CreateDocFrame
      orgSlug={orgSlug}
      slug={slug}
      folder={folder}
      chip={chip}
      onBack={onBack}
      onCreated={(id) => {
        env.registry.set(newDocRequest, null)
        env.navigate(`/orgs/${orgSlug}/projects/${slug}/docs/${id}`)
        env.close()
      }}
    />
  )
}

function CreateDocFrame({
  orgSlug,
  slug,
  folder,
  chip,
  onBack,
  onCreated
}: Readonly<{
  orgSlug: string
  slug: string
  folder: string | null
  chip: CommandPageProps["chip"]
  onBack: () => void
  onCreated: (id: DocId) => void
}>) {
  const req = docsRequest(orgSlug, slug)
  const create = useAtomSet(createDoc(req), { mode: "promiseExit" })
  const failure = mutationErrorText(useAtomValue(createDoc(req)))
  const [typed, setTyped] = useState("")
  const path = docPathIn(folder, typed)
  return (
    <CommandFrame
      chip={chip}
      placeholder={
        folder === null
          ? m.project_docs_create_placeholder()
          : m.project_docs_create_in_placeholder({ folder })
      }
      onBack={onBack}
      filter={false}
      onSearchChange={setTyped}
      notice={failure}
      empty={{
        icon: FilePlus2,
        title:
          typed.trim() === ""
            ? m.project_docs_create_empty()
            : m.project_docs_create_invalid(),
        description: ""
      }}
      items={
        path === null
          ? []
          : [
              {
                value: "create",
                label: m.project_docs_create_item({ path }),
                icon: FilePlus2
              }
            ]
      }
      onSelect={() => {
        if (path === null) return
        void create({
          payload: { path, content: "" },
          prediction: { id: pendingDocId() }
        }).then((exit) => {
          if (Exit.isSuccess(exit)) onCreated(exit.value.id)
        })
      }}
    />
  )
}
