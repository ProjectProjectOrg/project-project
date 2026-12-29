import { useAtomValue } from "@effect/atom-react"
import type { DocSummary } from "@pp/shared"
import { FileText } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import { TextLink } from "@pp/ui/text-link"
import { WeightLabel } from "@pp/ui/weight-label"
import { Link } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"

import { orgDocsFor, orgDocsRequest } from "@/features/docs/atoms/docs"
import { useDocsProject } from "@/features/docs/hooks/useDocsProject"
import { useSpaceView } from "@/features/docs/hooks/useSpaceView"
import { docLink, spaceDocsLink } from "@/features/docs/lib/docLink"
import { docsIn } from "@/features/docs/lib/docSpaces"
import { docBranch } from "@/features/docs/lib/docTree"
import { MetaRow } from "@/features/tickets/components/ticket-page/MetaRow"
import { m } from "@/paraglide/messages"

export function DocBranchPages({
  orgSlug,
  doc
}: Readonly<{ orgSlug: string; doc: DocSummary }>) {
  const tree = useAtomValue(orgDocsFor(orgDocsRequest(orgSlug)))
  const project = useDocsProject()
  const space = useSpaceView(orgSlug)(doc.space)
  if (!Result.isSuccess(tree)) return null
  const branch = docBranch(tree.value, doc.id)
  if (branch.length === 0) return null
  const count = docsIn(tree.value, doc.space).docs.length
  return (
    <MetaRow label={m.project_docs_branch()}>
      <nav
        aria-label={m.project_docs_branch()}
        className="-mx-2 flex w-[calc(100%+1rem)] flex-col items-start gap-1"
      >
        <ul className="flex w-full flex-col gap-px">
          {branch.map(({ node, depth }) => {
            const current = node.id === doc.id
            return (
              <li key={node.id}>
                <Link
                  {...docLink(orgSlug, node.id, project)}
                  aria-current={current ? "page" : undefined}
                  style={{ paddingLeft: `${0.5 + depth}rem` }}
                  className={cn(
                    "focus-ring flex h-7 items-center gap-2 rounded-md pr-2 text-body text-muted-foreground transition-[color,background-color,scale] duration-150 hover:bg-hover hover:text-foreground hover:duration-0 active:scale-[0.97]",
                    current && "bg-hover text-foreground"
                  )}
                >
                  <FileText className="size-4 shrink-0" strokeWidth={1.75} />
                  <span className="flex min-w-0 flex-1">
                    <WeightLabel active={current} truncate>
                      {node.title}
                    </WeightLabel>
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
        {count > branch.length ? (
          <span className="flex max-w-full px-2 text-caption">
            <TextLink
              render={<Link {...spaceDocsLink(orgSlug, doc.space)} />}
              className="truncate"
            >
              {m.project_docs_branch_all({ count, space: space.label })}
            </TextLink>
          </span>
        ) : null}
      </nav>
    </MetaRow>
  )
}
