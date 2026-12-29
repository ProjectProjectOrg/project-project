import { RegistryContext } from "@effect/atom-react"
import type { DocSpaceRef, DocSummary } from "@pp/shared"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuEmpty,
  DropdownMenuInput,
  DropdownMenuList,
  DropdownMenuRadioGroup,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { FolderInput } from "@pp/ui/icons"
import { PickerField, PickerFieldValue } from "@pp/ui/picker-field"
import { useContext } from "react"

import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import { useWritableSpaces } from "@/features/docs/hooks/useWritableSpaces"
import { moveToSpace, sameSpace, spaceKey } from "@/features/docs/lib/docSpaces"
import { moveDoc } from "@/features/docs/lib/moveDoc"
import { MetaRow } from "@/features/tickets/components/ticket-page/MetaRow"
import { m } from "@/paraglide/messages"

type DocMoveProps = Readonly<{
  orgSlug: string
  doc: Pick<DocSummary, "id" | "space" | "canWrite">
}>

const useSpaceChoices = (orgSlug: string, doc: DocMoveProps["doc"]) => {
  const spaces = useWritableSpaces(orgSlug)
  return doc.canWrite && spaces.some((space) => !sameSpace(space, doc.space))
    ? spaces
    : null
}

export function DocSpaceField({ orgSlug, doc }: DocMoveProps) {
  const choices = useSpaceChoices(orgSlug, doc)
  const { label, mark } = useSpaceView(orgSlug)(doc.space)
  if (choices === null)
    return (
      <MetaRow label={m.project_docs_meta_space()}>
        <span className="flex max-w-full items-center gap-2 text-body">
          {mark}
          <span className="min-w-0 truncate">{label}</span>
        </span>
      </MetaRow>
    )
  return (
    <MetaRow label={m.project_docs_meta_space()} inset="control">
      <PickerField>
        <DropdownMenu filterable>
          <DropdownMenuTrigger
            render={
              <PickerFieldValue
                truncate
                label={label}
                icon={mark}
                iconKey={spaceKey(doc.space)}
                aria-label={m.project_docs_space_change({ space: label })}
              />
            }
          />
          <DropdownMenuContent
            align="start"
            sideOffset={6}
            className="w-max max-w-[min(20rem,calc(100vw-2rem))] min-w-60"
          >
            <SpaceChoices orgSlug={orgSlug} doc={doc} spaces={choices} />
          </DropdownMenuContent>
        </DropdownMenu>
      </PickerField>
    </MetaRow>
  )
}

export function DocMoveItem({ orgSlug, doc }: DocMoveProps) {
  const choices = useSpaceChoices(orgSlug, doc)
  if (choices === null) return null
  return (
    <DropdownMenuSub filterable>
      <DropdownMenuSubTrigger>
        <FolderInput className="size-4" strokeWidth={1.75} />
        {m.project_docs_move_to()}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-60">
        <SpaceChoices orgSlug={orgSlug} doc={doc} spaces={choices} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

function SpaceChoices({
  orgSlug,
  doc,
  spaces
}: DocMoveProps & Readonly<{ spaces: ReadonlyArray<DocSpaceRef> }>) {
  const registry = useContext(RegistryContext)
  const spaceView = useSpaceView(orgSlug)
  return (
    <>
      <DropdownMenuInput
        placeholder={m.project_docs_space_filter()}
        aria-label={m.project_docs_space_filter()}
      />
      <DropdownMenuList className="max-h-72">
        <DropdownMenuRadioGroup
          value={spaceKey(doc.space)}
          onValueChange={(key) => {
            const space = spaces.find((each) => spaceKey(each) === key)
            if (space !== undefined && !sameSpace(space, doc.space))
              void moveDoc(
                registry,
                { orgSlug, id: doc.id },
                moveToSpace(space)
              )
          }}
          items={spaces.map((space) => {
            const { label, mark } = spaceView(space)
            return {
              value: spaceKey(space),
              textValue: label,
              closeOnClick: true,
              label: (
                <>
                  {mark}
                  <span className="min-w-0 truncate">{label}</span>
                </>
              )
            }
          })}
        />
      </DropdownMenuList>
      <DropdownMenuEmpty>{m.project_docs_space_no_match()}</DropdownMenuEmpty>
    </>
  )
}
