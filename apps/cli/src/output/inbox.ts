import { InboxEntry } from "@pp/shared"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import { actorName } from "./actor"

const decodeEntry = Schema.decodeUnknownOption(Schema.toEncoded(InboxEntry))

type Entry = typeof InboxEntry.Encoded

const excerptText = (excerpt: Entry["excerpt"]) =>
  excerpt === null
    ? null
    : excerpt
        .map((part) => (part.kind === "text" ? part.text : `@${part.handle}`))
        .join("")

const happened = (event: Entry["latest"]) =>
  Match.value(event).pipe(
    Match.discriminatorsExhaustive("kind")({
      assigned: () => "assigned you",
      mentioned: () => "mentioned you",
      commented: () => "commented",
      status_changed: ({ from, to }) => `moved it from ${from} to ${to}`,
      unblocked: ({ by }) => `${by} no longer blocks it`,
      archived: () => "archived it",
      moved: ({ fromProject, fromId }) =>
        `moved it here from ${fromProject} (${fromId})`,
      split: ({ into }) => `split it into ${into.join(", ")}`,
      reassigned: () => "changed its assignees",
      agent_start_failed: ({ error }) =>
        `couldn't start it (${"reason" in error ? `${error._tag}: ${error.reason}` : error._tag})`
    })
  )

const present = (entry: Entry) => ({
  ticket: `${entry.ticket.id} ${entry.ticket.title}`,
  project: entry.ticket.projectSlug,
  kind: entry.kind,
  state: entry.state,
  from: entry.actor === null ? "Someone" : actorName(entry.actor),
  did: happened(entry.latest),
  at: entry.latestAt,
  said: excerptText(entry.excerpt),
  id: entry.id,
  revision: entry.revision
})

export const presentInboxEntry = (item: Schema.Json) =>
  Option.match(decodeEntry(item), {
    onNone: () => item,
    onSome: present
  })
