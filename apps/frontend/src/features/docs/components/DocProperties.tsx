import type { Doc, DocSummary } from "@pp/shared"
import { MemberAvatar, type AvatarSubject } from "@pp/ui/member-avatar"
import type { ReactNode } from "react"

import { DocSpaceField } from "@/features/docs/components/DocMove"
import { MetaRow } from "@/features/tickets/components/ticket-page/MetaRow"
import { dateLocale } from "@/lib/dateLocale"
import { formatRelative, useNow } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

export function DocProperties({
  orgSlug,
  doc,
  placed,
  updatedAt,
  members,
  children
}: Readonly<{
  orgSlug: string
  doc: Doc
  placed: DocSummary
  updatedAt: Doc["updatedAt"]
  members: ReadonlyArray<AvatarSubject>
  children?: ReactNode
}>) {
  const now = useNow()
  const creator = members.find((member) => member.id === doc.createdBy)
  return (
    <aside className="min-w-0">
      <div className="flex min-w-0 flex-col gap-5 px-2 lg:sticky lg:top-6 lg:pt-3 lg:pl-5">
        <DocSpaceField orgSlug={orgSlug} doc={placed} />
        {creator === undefined ? null : (
          <MetaRow label={m.project_docs_meta_created_by()}>
            <span className="flex items-center gap-2 text-body">
              <MemberAvatar member={creator} size={20} />
              {creator.name ?? creator.email}
            </span>
          </MetaRow>
        )}
        {doc.createdAt === null ? null : (
          <MetaRow label={m.project_docs_meta_created()}>
            <time className="text-body" dateTime={doc.createdAt.toISOString()}>
              {doc.createdAt.toLocaleString(dateLocale(), {
                dateStyle: "medium",
                timeStyle: "short"
              })}
            </time>
          </MetaRow>
        )}
        {updatedAt === null ? null : (
          <MetaRow label={m.project_docs_meta_updated()}>
            <time
              className="text-body"
              dateTime={updatedAt.toISOString()}
              title={updatedAt.toLocaleString(dateLocale(), {
                dateStyle: "medium",
                timeStyle: "short"
              })}
            >
              {formatRelative(updatedAt, now)}
            </time>
          </MetaRow>
        )}
        {children}
      </div>
    </aside>
  )
}
