import type { InboxEntry } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Inbox } from "@pp/ui/inbox"
import { Link } from "@tanstack/react-router"

import { InboxActorMark } from "@/features/inbox/components/InboxActorMark"
import {
  InboxEntryMessage,
  reasonGlyph
} from "@/features/inbox/components/InboxEntryRow"
import { m } from "@/paraglide/messages"

// The entry on top of its open ticket, so the pane starts with why it's here.
// A comment links down to itself in the activity, which opens its thread.
export function InboxEntryReason({
  orgSlug,
  entry
}: Readonly<{ orgSlug: string; entry: InboxEntry }>) {
  return (
    <Inbox.Reason className="-mx-4">
      <Inbox.Avatar reason={reasonGlyph(entry)}>
        <InboxActorMark actor={entry.actor} />
      </Inbox.Avatar>
      <InboxEntryMessage orgSlug={orgSlug} entry={entry} />
      {entry.commentId === null ? null : (
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 self-start justify-self-start"
          render={
            <Link
              to="/orgs/$orgSlug/inbox"
              params={{ orgSlug }}
              search={{ entry: entry.id }}
              hash={entry.commentId}
            />
          }
        >
          {m.inbox_reason_go_to_comment()}
        </Button>
      )}
    </Inbox.Reason>
  )
}
