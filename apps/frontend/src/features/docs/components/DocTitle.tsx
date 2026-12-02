import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-react"
import { docName, parentFolder, type Doc } from "@pp/shared"
import * as Exit from "effect/Exit"
import { useContext, useEffect, useRef, useState } from "react"

import { docsRequest, moveDoc } from "@/features/docs/atoms/docs"
import { focusDocTitle } from "@/features/docs/atoms/focusDocTitle"
import { docPathIn } from "@/features/docs/lib/docTree"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

export function DocTitle({
  doc,
  canEdit
}: Readonly<{ doc: Doc; canEdit: boolean }>) {
  const name = docName(doc.path)
  return canEdit ? (
    <EditableTitle key={doc.path} doc={doc} name={name} />
  ) : (
    <h1 className="min-w-0 truncate">{name}</h1>
  )
}

function EditableTitle({ doc, name }: Readonly<{ doc: Doc; name: string }>) {
  const { orgSlug, slug } = useProjectRoute()
  const registry = useContext(RegistryContext)
  const move = useAtomSet(
    moveDoc({ req: docsRequest(orgSlug, slug), id: doc.id }),
    { mode: "promiseExit" }
  )
  const focusId = useAtomValue(focusDocTitle)
  const input = useRef<HTMLInputElement>(null)
  const cancelled = useRef(false)
  const [draft, setDraft] = useState(name)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (focusId !== doc.id) return
    input.current?.focus()
    input.current?.select()
    registry.set(focusDocTitle, null)
  }, [focusId, doc.id, registry])

  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false
      setDraft(name)
      setError(null)
      return
    }
    const typed = draft.trim()
    if (typed === "" || typed === name) {
      setDraft(name)
      return
    }
    const path = docPathIn(parentFolder(doc.path), typed)
    if (path === null) {
      setError(m.project_docs_name_invalid())
      return
    }
    setError(null)
    void move({ path }).then((exit) => {
      if (Exit.isSuccess(exit)) return
      setError(describeCause(exit.cause))
      setDraft(name)
    })
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <h1 className="min-w-0">
        <input
          ref={input}
          aria-label={m.project_docs_rename()}
          value={draft}
          onChange={(event) => {
            setDraft(event.currentTarget.value)
            setError(null)
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              event.currentTarget.blur()
            }
            if (event.key === "Escape") {
              event.preventDefault()
              cancelled.current = true
              event.currentTarget.blur()
            }
          }}
          className="w-full min-w-0 truncate bg-transparent outline-none"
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
