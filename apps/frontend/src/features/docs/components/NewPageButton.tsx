import type { DocSpaceRef } from "@pp/shared"
import { Button } from "@pp/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { Plus } from "@pp/ui/icons"
import type { ComponentProps } from "react"

import { useCreateDoc } from "@/features/docs/hooks/useCreateDoc"
import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import { spaceKey } from "@/features/docs/lib/docSpaces"
import { m } from "@/paraglide/messages"

export function NewPageButton({
  orgSlug,
  spaces,
  variant = "secondary"
}: Readonly<{
  orgSlug: string
  spaces: ReadonlyArray<DocSpaceRef>
  variant?: Extract<
    ComponentProps<typeof Button>["variant"],
    "primary" | "secondary"
  >
}>) {
  const createDoc = useCreateDoc()
  const spaceView = useSpaceView(orgSlug)
  const [only] = spaces
  if (only === undefined) return null
  const create = (space: DocSpaceRef) =>
    createDoc({ orgSlug, space, parentId: null })
  if (spaces.length === 1)
    return (
      <Button
        variant={variant}
        size="sm"
        leadingIcon={Plus}
        onClick={() => create(only)}
      >
        {m.project_docs_new_doc()}
      </Button>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant={variant} size="sm" leadingIcon={Plus} />}
      >
        {m.project_docs_new_doc()}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={variant === "primary" ? "center" : "end"}
        className="w-56"
      >
        {spaces.map((space) => {
          const { mark, label } = spaceView(space)
          return (
            <DropdownMenuItem
              key={spaceKey(space)}
              onClick={() => create(space)}
            >
              {mark}
              <span className="truncate">{label}</span>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
