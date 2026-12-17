import type { Doc } from "@pp/shared"
import { MemberAvatar, type AvatarSubject } from "@pp/ui/member-avatar"

import { dateLocale } from "@/lib/dateLocale"
import { formatRelative, useNow } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

export function DocByline({
  createdBy,
  updatedAt,
  members
}: Readonly<{
  createdBy: Doc["createdBy"]
  updatedAt: Doc["updatedAt"]
  members: ReadonlyArray<AvatarSubject>
}>) {
  const now = useNow()
  const creator = members.find((member) => member.id === createdBy)
  if (creator === undefined && updatedAt === null) return null
  return (
    <div className="flex items-center gap-1.5 text-caption text-muted-foreground">
      {creator === undefined ? null : (
        <MemberAvatar
          member={creator}
          size={16}
          label={m.project_docs_created_by({ name: creator.name ?? "" })}
        />
      )}
      {updatedAt === null ? null : (
        <time
          dateTime={updatedAt.toISOString()}
          title={updatedAt.toLocaleString(dateLocale(), {
            dateStyle: "medium",
            timeStyle: "short"
          })}
        >
          {m.project_docs_updated({ when: formatRelative(updatedAt, now) })}
        </time>
      )}
    </div>
  )
}
