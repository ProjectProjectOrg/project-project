import { formatTicketMentionId, TicketId } from "@pp/shared"
import * as Schema from "effect/Schema"

import type { MentionScope } from "./scope"

const isTicketId = Schema.is(TicketId)

const TICKET_PATH =
  /^\/orgs\/([^/]+)\/projects\/([^/]+)\/tickets\/([^/?#]+)\/?$/u

// What a paste turns into a ticket chip: a link to a ticket in this org on
// this app, or a bare key of the project being written in ("AV-9"). Other
// text that only looks like a key ("UTF-8", "HTTP-2") stays text, which is
// why a bare key needs the scope's project key. Returns the mention id.
export function pastedTicketMention(
  text: string,
  scope: MentionScope,
  origin: string
) {
  if (
    scope.projectKey !== undefined &&
    isTicketId(text) &&
    text.slice(0, text.lastIndexOf("-")) === scope.projectKey
  )
    return text
  if (!URL.canParse(text)) return null
  const url = new URL(text)
  if (url.origin !== origin) return null
  // Slugs and keys are URL-safe, so the path is matched as it is: nothing
  // to decode, and a malformed escape just doesn't match.
  const [, org, slug, id] = TICKET_PATH.exec(url.pathname) ?? []
  if (org !== scope.orgSlug || slug === undefined || !isTicketId(id))
    return null
  return formatTicketMentionId({
    projectSlug: slug === scope.slug ? null : slug,
    ticketId: id
  })
}
