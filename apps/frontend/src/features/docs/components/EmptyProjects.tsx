import type { DocSpaceSummary } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { useState } from "react"

import { useCreateDoc } from "@/features/docs/hooks/useCreateDoc"
import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import { spaceKey } from "@/features/docs/lib/docSpaces"
import { m } from "@/paraglide/messages"

export function EmptyProjects({
  orgSlug,
  spaces
}: Readonly<{ orgSlug: string; spaces: ReadonlyArray<DocSpaceSummary> }>) {
  const spaceView = useSpaceView(orgSlug)
  const createDoc = useCreateDoc()
  const [open, setOpen] = useState(false)
  if (spaces.length === 0) return null
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {open
          ? m.project_docs_empty_projects_hide()
          : m.project_docs_empty_projects_show({ count: spaces.length })}
      </Button>
      {open ? (
        <ul className="flex w-full flex-col">
          {spaces.map((space) => {
            const { mark, label } = spaceView(space)
            return (
              <li
                key={spaceKey(space)}
                className="flex h-10 items-center gap-2 px-3 text-body text-muted-foreground"
              >
                {mark}
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {space.canWrite ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      createDoc({ orgSlug, space, parentId: null })
                    }
                  >
                    {m.project_docs_new_doc()}
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
