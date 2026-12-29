import type { DocId, DocSpaceRef, DocTree } from "@pp/shared"
import { Button } from "@pp/ui/button"
import {
  CommandMenu,
  CommandMenuEmpty,
  CommandMenuFooter,
  CommandMenuInput,
  CommandMenuItem,
  CommandMenuList
} from "@pp/ui/command-menu"
import { FileText, Plus } from "@pp/ui/icons"
import { WeightLabel } from "@pp/ui/weight-label"
import { Link, useNavigate } from "@tanstack/react-router"
import { useEffect, useRef, useState } from "react"

import { useCreateDoc } from "@/features/docs/hooks/useCreateDoc"
import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import { useWritableSpaces } from "@/features/docs/hooks/useWritableSpaces"
import { docLink, spaceDocsLink } from "@/features/docs/lib/docLink"
import { docsIn, sameSpace } from "@/features/docs/lib/docSpaces"
import { jumpRows } from "@/features/docs/lib/docTree"
import { m } from "@/paraglide/messages"

export function DocJumpMenu({
  orgSlug,
  tree,
  space,
  openId,
  project,
  onClose
}: Readonly<{
  orgSlug: string
  tree: DocTree
  space: DocSpaceRef
  openId: DocId
  project: string | null
  onClose: () => void
}>) {
  const [filter, setFilter] = useState("")
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus({ preventScroll: true })
  }, [])
  const navigate = useNavigate()
  const createDoc = useCreateDoc()
  const { label } = useSpaceView(orgSlug)(space)
  const canWrite = useWritableSpaces(orgSlug).some((each) =>
    sameSpace(each, space)
  )
  const rows = jumpRows(docsIn(tree, space), filter)
  const prompt = m.project_docs_jump_filter({ space: label })
  return (
    <CommandMenu
      className="max-h-[min(26rem,70dvh)]"
      items={rows.map(({ doc }) => ({
        value: doc.id,
        label: doc.title
      }))}
      initialValue={openId}
      resetKey={filter}
      onSelect={({ value }) => {
        onClose()
        void navigate(docLink(orgSlug, value, project))
      }}
    >
      <CommandMenuInput
        ref={input}
        aria-label={prompt}
        placeholder={prompt}
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      <CommandMenuList
        renderItem={(item, index) => {
          const row = rows[index]
          if (row === undefined) return null
          const current = item.value === openId
          return (
            <CommandMenuItem
              value={item.value}
              checked={current}
              aria-current={current ? "page" : undefined}
              style={{ paddingLeft: `${0.5 + row.depth}rem` }}
            >
              <FileText strokeWidth={1.75} />
              <span className="flex min-w-0 flex-1">
                <WeightLabel active={current} truncate>
                  {item.label}
                </WeightLabel>
              </span>
              {row.parent === null ? null : (
                <span className="flex max-w-1/2 min-w-0 shrink-0 text-muted-foreground">
                  <WeightLabel active={false} truncate>
                    {row.parent}
                  </WeightLabel>
                </span>
              )}
            </CommandMenuItem>
          )
        }}
      >
        <CommandMenuEmpty>{m.project_docs_home_no_match()}</CommandMenuEmpty>
      </CommandMenuList>
      <CommandMenuFooter divider>
        <div className="-mx-2.5 flex min-w-0 flex-1 items-center gap-2">
          {canWrite ? (
            <Button
              variant="ghost"
              size="sm"
              leadingIcon={Plus}
              onClick={() => {
                onClose()
                createDoc({ orgSlug, space, parentId: null })
              }}
            >
              {m.project_docs_new_doc()}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto min-w-0"
            render={
              <Link {...spaceDocsLink(orgSlug, space)} onClick={onClose} />
            }
          >
            <span className="truncate">
              {m.project_docs_jump_open({ space: label })}
            </span>
          </Button>
        </div>
      </CommandMenuFooter>
    </CommandMenu>
  )
}
