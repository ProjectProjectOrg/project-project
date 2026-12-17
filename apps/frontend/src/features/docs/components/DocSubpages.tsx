import { useAtomValue } from "@effect/atom-react"
import type { DocId } from "@pp/shared"
import { Button } from "@pp/ui/button"
import {
  Disclosure,
  DisclosurePanel,
  DisclosureTrigger
} from "@pp/ui/disclosure"
import { Plus } from "@pp/ui/icons"
import { ListHoverScope, listGridClassName } from "@pp/ui/list-row"
import * as Result from "effect/reactivity/AsyncResult"
import { useState } from "react"

import { docsFor, docsRequest } from "@/features/docs/atoms/docs"
import { DocRow } from "@/features/docs/components/DocRow"
import { useCreateDoc } from "@/features/docs/hooks/useCreateDoc"
import { canHaveSubpages, childrenOf } from "@/features/docs/lib/docTree"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { useNow } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

export function DocSubpages({
  id,
  canEdit
}: Readonly<{ id: DocId; canEdit: boolean }>) {
  const { orgSlug, slug } = useProjectRoute()
  const result = useAtomValue(docsFor(docsRequest(orgSlug, slug)))
  const createDoc = useCreateDoc()
  const now = useNow()
  const [open, setOpen] = useState(true)
  const [failure, setFailure] = useState<string | null>(null)
  if (!Result.isSuccess(result)) return null
  const subpages = childrenOf(result.value, id)
  const canAdd = canEdit && canHaveSubpages(result.value, id)
  if (subpages.length === 0) return null
  const add = () =>
    void createDoc({ orgSlug, slug, parentId: id }).then(setFailure)
  return (
    <Disclosure
      open={open}
      onOpenChange={setOpen}
      render={
        // One edge for the doc's title, the heading's text, the page icons
        // and the body: the section reaches out by the distance from a row's
        // edge to its icon (padding, gap, the 16px icon centred in its cell),
        // and the heading is padded back by the same.
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- the distance from a row's edge to its icon
        <section className="-ml-(--subpage-edge) flex flex-col pb-4 [--subpage-edge:calc(var(--list-pad-start)+var(--list-row-gap)+(var(--list-icon)-1rem)/2)]" />
      }
    >
      <div className="flex items-center gap-1 pl-(--subpage-edge)">
        <h2>
          <DisclosureTrigger
            label={m.project_docs_subpages()}
            count={subpages.length}
          />
        </h2>
        {canAdd && (
          <Button
            type="button"
            variant="ghost"
            size="square-7"
            aria-label={m.project_docs_new_doc_here()}
            onClick={add}
            className="mr-2 ml-auto"
          >
            <Plus className="size-4" strokeWidth={1.75} />
          </Button>
        )}
      </div>
      {failure && (
        <p
          role="alert"
          className="pt-2 pl-(--subpage-edge) text-body text-destructive"
        >
          {failure}
        </p>
      )}
      <DisclosurePanel>
        <ListHoverScope className="pt-2 [--list-lead-gap:var(--list-row-gap)] [--list-lead:0px]">
          <div data-native-menu className={listGridClassName}>
            {subpages.map((doc) => (
              <DocRow key={doc.id} doc={doc} parents={[]} now={now} />
            ))}
          </div>
        </ListHoverScope>
      </DisclosurePanel>
    </Disclosure>
  )
}
