import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-react"
import { DocTitle as Title, type Doc } from "@pp/shared"
import * as Exit from "effect/Exit"
import * as Schema from "effect/Schema"
import { useContext, useEffect, useRef, useState } from "react"

import { docsRequest, renameDoc } from "@/features/docs/atoms/docs"
import { focusDocTitle } from "@/features/docs/atoms/focusDocTitle"
import { caretOnLastLine } from "@/features/docs/lib/caretLine"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { useFitTextarea } from "@/hooks/useFitTextarea"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

const isDocTitle = Schema.is(Title)

export function DocTitle({
  doc,
  canEdit
}: Readonly<{ doc: Doc; canEdit: boolean }>) {
  return canEdit ? (
    <EditableTitle key={doc.title} doc={doc} />
  ) : (
    <h1 className="min-w-0 text-display font-semibold wrap-anywhere">
      {doc.title}
    </h1>
  )
}

function EditableTitle({ doc }: Readonly<{ doc: Doc }>) {
  const { orgSlug, slug } = useProjectRoute()
  const registry = useContext(RegistryContext)
  const rename = useAtomSet(
    renameDoc({ req: docsRequest(orgSlug, slug), id: doc.id }),
    { mode: "promiseExit" }
  )
  const focusId = useAtomValue(focusDocTitle)
  const input = useRef<HTMLTextAreaElement>(null)
  const cancelled = useRef(false)
  const [draft, setDraft] = useState(doc.title)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (focusId !== doc.id) return
    input.current?.focus()
    input.current?.select()
    registry.set(focusDocTitle, null)
  }, [focusId, doc.id, registry])

  useFitTextarea(input, draft)

  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false
      setDraft(doc.title)
      setError(null)
      return
    }
    const typed = draft.trim()
    if (typed === "" || typed === doc.title) {
      setDraft(doc.title)
      return
    }
    if (!isDocTitle(typed)) {
      setError(m.project_docs_title_invalid())
      return
    }
    setError(null)
    void rename({ title: typed }).then((exit) => {
      if (Exit.isSuccess(exit)) return
      setError(describeCause(exit.cause))
      setDraft(doc.title)
    })
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <h1 className="min-w-0 text-display font-semibold">
        <textarea
          ref={input}
          rows={1}
          data-doc-title
          aria-label={m.project_docs_rename()}
          value={draft}
          onChange={(event) => {
            setDraft(event.currentTarget.value.replace(/\r?\n/g, " "))
            setError(null)
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" ||
              (event.key === "ArrowDown" &&
                caretOnLastLine(event.currentTarget))
            ) {
              event.preventDefault()
              event.currentTarget.blur()
              event.currentTarget
                .closest("[data-doc-page]")
                ?.querySelector<HTMLElement>(
                  "[data-doc-body] [contenteditable='true']"
                )
                ?.focus()
            }
            if (event.key === "Escape") {
              event.preventDefault()
              cancelled.current = true
              event.currentTarget.blur()
            }
          }}
          className="block w-full min-w-0 resize-none overflow-hidden bg-transparent wrap-anywhere outline-none"
        />
      </h1>
      {error === null ? null : (
        <p role="alert" className="text-caption text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
