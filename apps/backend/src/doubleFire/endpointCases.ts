// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { setTimeout as sleep } from "node:timers/promises"

import { FixReferenceAction, PinTarget, TicketId } from "@pp/shared"
import * as DateTime from "effect/DateTime"

import type { Case } from "./fire"
import type { Json } from "./harness"
import type { World } from "./world"

export const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
  ),
  (char) => char.charCodeAt(0)
)

const viewSettings = {
  opens: "backlog",
  layout: "list",
  grouping: "status",
  sort: { key: "manual", dir: "asc" },
  filter: {}
}
const block = {
  key: "risk",
  name: "Risk",
  icon: "Zap",
  description: "Risks",
  sync: false,
  content: "Text"
}
const type = {
  key: "spike",
  name: "Spike",
  icon: "Zap",
  description: "Spikes",
  priority: null,
  tags: [],
  body: "Text"
}

export const post = (path: string, body?: Json) => ({
  method: "POST",
  path,
  body
})
export const put = (path: string, body?: Json) => ({
  method: "PUT",
  path,
  body
})
export const patch = (path: string, body?: Json) => ({
  method: "PATCH",
  path,
  body
})
export const remove = (path: string) => ({ method: "DELETE", path })

export const invite = async (w: World) => {
  await w.post(`${w.org}/members`, {
    email: w.email(w.outsider),
    role: "member"
  })
  const { rows } = await w.sql(
    "select id from invitation where organization_id=$1",
    [w.tag]
  )
  return rows[0].id
}

const comment = async (w: World, ticket: string, body = "Comment") =>
  w.idOf(await w.post(`${w.project}/tickets/${ticket}/comments`, { body }))

export const inboxEntry = async (w: World) => {
  const ticket = await w.ticket()
  await w.ok({
    method: "PATCH",
    path: `${w.project}/tickets/${ticket}`,
    body: { assignees: [w.dev] }
  })
  for (let attempt = 0; attempt < 50; attempt++) {
    const { rows } = await w.sql(
      "select id, revision from inbox_entry where user_id=$1",
      [w.dev]
    )
    if (rows[0])
      return { ticket, id: rows[0].id, revision: Number(rows[0].revision) }
    await sleep(20)
  }
  throw new Error("No inbox entry")
}

const dot = {
  filename: "dot.png",
  contentType: "image/png",
  byteSize: png.byteLength
}

const uploaded = async (w: World, prepare: ReturnType<typeof post>) => {
  await w.storage()
  const prepared = await w.ok(prepare)
  const url = w.idOf(prepared, "uploadUrl")
  // @effect-diagnostics-next-line globalFetch:off
  await fetch(url, {
    method: "PUT",
    body: png,
    headers: { "content-type": "image/png" }
  })
  return w.idOf(prepared)
}

export const attachment = (w: World) =>
  uploaded(w, post(`${w.project}/attachments/prepare`, dot))

const pinTicket = async (w: World) => {
  const ref = await w.ticket()
  await w.post(
    `${w.project}/pins`,
    PinTarget.cases.ticket.make({ ref: TicketId.make(ref) })
  )
  return ref
}

const personalView = (id: string) => ({
  id,
  name: "Mine",
  settings: viewSettings
})

const sharedView = async (w: World) =>
  w.idOf(
    await w.post(`${w.project}/views`, {
      name: "Shared",
      settings: viewSettings
    }),
    "key"
  )

const email = {
  host: "93.184.216.34",
  port: 465,
  security: "tls",
  username: "mail",
  senderName: "Mail",
  senderEmail: "mail@example.test",
  replyTo: null,
  password: "password"
}

export const endpointCases = {
  "auth.updateSettings": async () =>
    patch("/api/me/settings", { chipColors: "rich" }),
  "org.rename": async (w) => patch(w.org, { name: "Renamed" }),
  "org.softDelete": async (w) => post(`${w.org}/soft-delete`),
  "org.restore": async (w) => {
    await w.post(`${w.org}/soft-delete`)
    return post(`${w.org}/restore`)
  },
  "org.inviteMember": async (w) =>
    post(`${w.org}/members`, { email: w.email(w.outsider), role: "member" }),
  "org.updateMemberRole": async (w) =>
    patch(`${w.org}/members/${w.dev}`, { role: "admin" }),
  "org.removeMember": async (w) => remove(`${w.org}/members/${w.dev}`),
  "org.cancelInvitation": async (w) =>
    remove(`${w.org}/invitations/${await invite(w)}`),
  "org.transferOwnership": async (w) => {
    await w.ok(patch(`${w.org}/members/${w.dev}`, { role: "admin" }))
    return post(`${w.org}/transfer-ownership`, { userId: w.dev })
  },
  "org.setActive": async (w) => post(`${w.org}/active`),
  "org.leave": async (w) => ({ ...post(`${w.org}/leave`), as: w.dev }),
  "invitations.accept": async (w) => ({
    ...post(`/api/invitations/${await invite(w)}/accept`),
    as: w.outsider
  }),
  "invitations.reject": async (w) => ({
    ...post(`/api/invitations/${await invite(w)}/reject`),
    as: w.outsider
  }),
  "projects.create": async (w) =>
    post(`${w.org}/projects`, { name: "Beta", key: "BE" }),
  "projects.update": async (w) => patch(w.project, { name: "Renamed" }),
  "projects.delete": async (w) => {
    await w.ticket()
    return remove(w.project)
  },
  "projects.updateSetup": async (w) =>
    patch(`${w.project}/setup`, {
      workflowReviewedAt: "2026-12-29T00:00:00.000Z"
    }),
  "projects.addMember": async (w) =>
    post(`${w.project}/members`, {
      email: w.email(w.outsider),
      role: "developer"
    }),
  "projects.updateMember": async (w) =>
    patch(`${w.project}/members/${w.dev}`, { role: "tester" }),
  "projects.removeMember": async (w) => remove(`${w.project}/members/${w.dev}`),
  "projects.leave": async (w) => ({
    ...post(`${w.project}/leave`),
    as: w.dev
  }),
  "projects.cancelPendingMember": async (w) => {
    await w.post(`${w.project}/members`, {
      email: `${w.tag}-new@example.test`,
      role: "developer"
    })
    const { rows } = await w.sql(
      "select id from invitation where organization_id=$1",
      [w.tag]
    )
    return remove(`${w.project}/pending-members/${rows[0].id}`)
  },
  "projectReferences.fix": async (w) => {
    await w.addBrokenReference(await w.ticket("Broken", { body: "See" }))
    return post(`${w.project}/references/fix`, {
      kind: "ticket",
      target: "AL-99",
      ticketId: null,
      action: FixReferenceAction.cases.plain.make({})
    })
  },
  "docs.orgCreate": async (w) =>
    post(`${w.org}/docs`, {
      space: "general",
      title: "Doc",
      parentId: null,
      content: "Body"
    }),
  "docs.orgUpdate": async (w) =>
    put(`${w.org}/docs/${await w.doc()}`, { content: "Changed" }),
  "docs.orgDelete": async (w) => remove(`${w.org}/docs/${await w.doc()}`),
  "docs.orgRename": async (w) =>
    post(`${w.org}/docs/${await w.doc()}/rename`, { title: "Renamed" }),
  "docs.orgMove": async (w) =>
    post(`${w.org}/docs/${await w.doc()}/move`, {
      parentId: null,
      targetSpace: "general"
    }),
  "docs.orgPin": async (w) =>
    post(`${w.org}/docs/${await w.doc()}/pin`, { pinned: true }),
  "sidebarPins.pinDoc": async (w) => put(`${w.org}/pins/docs/${await w.doc()}`),
  "sidebarPins.unpinDoc": async (w) => {
    const path = `${w.org}/pins/docs/${await w.doc()}`
    await w.put(path)
    return remove(path)
  },
  "storage.connect": async (w) =>
    put(`${w.org}/storage`, {
      endpoint: w.app.outbound.storageUrl,
      bucket: "bucket",
      region: "auto",
      accessKeyId: "key",
      secretAccessKey: "secret",
      keyPrefix: w.tag,
      forcePathStyle: true
    }),
  "storage.disconnect": async (w) => {
    await w.storage()
    return remove(`${w.org}/storage`)
  },
  "orgEmail.save": async (w) => put(`${w.org}/email`, email),
  "orgEmail.disconnect": async (w) => {
    await w.put(`${w.org}/email`, email)
    return remove(`${w.org}/email`)
  },
  "orgEmail.test": async (w) => {
    await w.put(`${w.org}/email`, email)
    return post(`${w.org}/email/test`)
  },
  "attachments.prepare": async (w) => {
    await w.storage()
    return post(`${w.project}/attachments/prepare`, dot)
  },
  "attachments.prepareForDoc": async (w) => {
    await w.storage()
    return post(`${w.org}/attachments/prepare`, { ...dot, space: "general" })
  },
  "attachments.commitForDoc": async (w) => {
    const prepare = post(`${w.org}/attachments/prepare`, {
      ...dot,
      space: "general"
    })
    return post(`${w.org}/attachments/${await uploaded(w, prepare)}/commit`)
  },
  "attachments.commit": async (w) =>
    post(`${w.project}/attachments/${await attachment(w)}/commit`),
  "attachments.remove": async (w) => {
    const id = await attachment(w)
    await w.post(`${w.project}/attachments/${id}/commit`)
    return remove(`${w.org}/attachments/${id}`)
  },
  "tickets.content": async (w) =>
    post(`${w.project}/tickets/content`, {
      ids: [await w.ticket()],
      kinds: ["Detail"]
    }),
  "tickets.bulkUpdate": async (w) =>
    post(`${w.project}/tickets/bulk`, {
      tickets: [await w.ticket(), await w.ticket()],
      patch: { status: "done", assignees: { add: [w.dev] } }
    }),
  "tickets.bulkArchive": async (w) =>
    post(`${w.project}/tickets/bulk/archive`, {
      tickets: [await w.ticket(), await w.ticket()],
      reason: "Old"
    }),
  "tickets.bulkDelete": async (w) =>
    post(`${w.project}/tickets/bulk/delete`, {
      tickets: [await w.ticket(), await w.ticket()]
    }),
  "tickets.create": async (w) =>
    post(`${w.project}/tickets`, { title: "Ticket" }),
  "tickets.quickCreate": async (w) =>
    post(`${w.project}/tickets/quick`, { title: "Ticket" }),
  "tickets.clearStaleEstimates": async (w) => {
    await w.ok(patch(w.project, { estimation: "points" }))
    await w.ticket("Sized", { estimate: { unit: "points", value: 3 } })
    await w.ok(patch(w.project, { estimation: "tshirt" }))
    return post(`${w.project}/estimates/clear-stale`)
  },
  "tickets.update": async (w) =>
    patch(`${w.project}/tickets/${await w.ticket()}`, {
      status: "done",
      body: "Changed",
      assignees: [w.dev]
    }),
  "tickets.delete": async (w) =>
    remove(`${w.project}/tickets/${await w.ticket()}`),
  "tickets.archive": async (w) =>
    post(`${w.project}/tickets/${await w.ticket()}/archive`, {
      reason: "Old"
    }),
  "tickets.unarchive": async (w) => {
    const id = await w.ticket()
    await w.post(`${w.project}/tickets/${id}/archive`, {})
    return post(`${w.project}/tickets/${id}/unarchive`)
  },
  "tickets.mark": async (w) =>
    post(`${w.project}/tickets/${await w.ticket()}/mark`, {
      kind: "related",
      target: await w.ticket()
    }),
  "tickets.unmark": async (w) => {
    const path = `${w.project}/tickets/${await w.ticket()}`
    const body = { kind: "blockedBy", target: await w.ticket() }
    await w.post(`${path}/mark`, body)
    return post(`${path}/unmark`, body)
  },
  "tickets.split": async (w) =>
    post(`${w.project}/tickets/${await w.ticket()}/split`, {
      results: ["One", "Two"].map((title) => ({
        title,
        type: null,
        status: "todo",
        priority: "med",
        sprintId: null,
        assignees: []
      }))
    }),
  "tickets.move": async (w) => {
    await w.secondProject()
    return post(`${w.project}/tickets/${await w.ticket()}/move`, {
      toProject: "beta"
    })
  },
  "ticketComments.create": async (w) =>
    post(`${w.project}/tickets/${await w.ticket()}/comments`, {
      body: "Comment"
    }),
  "ticketComments.update": async (w) => {
    const ticket = await w.ticket()
    return patch(
      `${w.project}/tickets/${ticket}/comments/${await comment(w, ticket)}`,
      { body: "Changed" }
    )
  },
  "ticketComments.delete": async (w) => {
    const ticket = await w.ticket()
    return remove(
      `${w.project}/tickets/${ticket}/comments/${await comment(w, ticket)}`
    )
  },
  "ticketComments.resolve": async (w) => {
    const ticket = await w.ticket()
    return put(
      `${w.project}/tickets/${ticket}/comments/${await comment(w, ticket)}/resolution`
    )
  },
  "ticketComments.unresolve": async (w) => {
    const ticket = await w.ticket()
    const path = `${w.project}/tickets/${ticket}/comments/${await comment(w, ticket)}/resolution`
    await w.put(path)
    return remove(path)
  },
  "ticketSubscriptions.subscribe": async (w) => ({
    ...put(`${w.project}/tickets/${await w.ticket()}/subscription`),
    as: w.dev
  }),
  "ticketSubscriptions.unsubscribe": async (w) =>
    remove(`${w.project}/tickets/${await w.ticket()}/subscription`),
  "inbox.markRead": async (w) => {
    const { id, revision } = await inboxEntry(w)
    return {
      ...put(`${w.org}/inbox/entries/${id}/read`, { revision }),
      as: w.dev
    }
  },
  "inbox.markUnread": async (w) => {
    const { id, revision } = await inboxEntry(w)
    await w.ok({
      ...put(`${w.org}/inbox/entries/${id}/read`, { revision }),
      as: w.dev
    })
    return { ...put(`${w.org}/inbox/entries/${id}/unread`), as: w.dev }
  },
  "inbox.remove": async (w) => {
    const { id, revision } = await inboxEntry(w)
    return {
      ...remove(`${w.org}/inbox/entries/${id}?revision=${revision}`),
      as: w.dev
    }
  },
  "inbox.markAllRead": async (w) => {
    await inboxEntry(w)
    return {
      ...put(`${w.org}/inbox/read`, {
        upTo: DateTime.formatIso(DateTime.nowUnsafe())
      }),
      as: w.dev
    }
  },
  "inbox.markTicketRead": async (w) => {
    const { ticket } = await inboxEntry(w)
    return { ...put(`${w.project}/tickets/${ticket}/read`), as: w.dev }
  },
  "sidebarPins.pin": async (w) =>
    post(
      `${w.project}/pins`,
      PinTarget.cases.ticket.make({ ref: TicketId.make(await w.ticket()) })
    ),
  "sidebarPins.reorder": async (w) =>
    patch(`${w.project}/pins/ticket/${await pinTicket(w)}`, {
      orderKey: "a5"
    }),
  "sidebarPins.unpin": async (w) =>
    remove(`${w.project}/pins/ticket/${await pinTicket(w)}`),
  "sidebarPins.createView": async (w) =>
    post(`${w.project}/personal-views`, personalView(randomUUID())),
  "sidebarPins.updateView": async (w) => {
    const id = randomUUID()
    await w.post(`${w.project}/personal-views`, personalView(id))
    return patch(`${w.project}/personal-views/${id}`, { name: "Renamed" })
  },
  "tags.create": async (w) =>
    post(`${w.project}/tags`, { name: "urgent", color: "#ff0000" }),
  "tags.update": async (w) => {
    await w.post(`${w.project}/tags`, { name: "urgent" })
    await w.ticket("Tagged", { tags: ["urgent"] })
    return patch(`${w.project}/tags/urgent`, { name: "later" })
  },
  "tags.delete": async (w) => {
    await w.post(`${w.project}/tags`, { name: "urgent" })
    await w.ticket("Tagged", { tags: ["urgent"] })
    return remove(`${w.project}/tags/urgent`)
  },
  "statuses.create": async (w) =>
    post(`${w.project}/statuses`, { label: "Review", phase: "started" }),
  "statuses.update": async (w) => {
    await w.post(`${w.project}/statuses`, { label: "Review", phase: "started" })
    return patch(`${w.project}/statuses/review`, { label: "Checking" })
  },
  "statuses.remove": async (w) => {
    await w.post(`${w.project}/statuses`, { label: "Review", phase: "started" })
    await w.ticket("Busy", { status: "review" })
    return remove(`${w.project}/statuses/review?reassignTo=todo`)
  },
  "statuses.reorder": async (w) =>
    patch(`${w.project}/statuses/in_progress/order`, {
      phase: "started",
      orderKey: "a5"
    }),
  "gitAutomation.update": async (w) =>
    patch(`${w.project}/git-automation`, { forwardOnly: false }),
  "groups.create": async (w) =>
    post(`${w.project}/groups`, {
      name: "Sprint",
      kind: "sprint",
      tickets: [await w.ticket()]
    }),
  "groups.update": async (w) =>
    patch(`${w.project}/groups/${await w.group()}`, { name: "Renamed" }),
  "groups.delete": async (w) =>
    remove(
      `${w.project}/groups/${await w.group("Sprint", { tickets: [await w.ticket()] })}`
    ),
  "groups.updateTickets": async (w) =>
    patch(`${w.project}/groups/${await w.group()}/tickets`, {
      tickets: [await w.ticket()]
    }),
  "groups.addTickets": async (w) =>
    patch(`${w.project}/groups/${await w.group()}/tickets/add`, {
      tickets: [await w.ticket()]
    }),
  "groups.removeTickets": async (w) => {
    const ticket = await w.ticket()
    const id = await w.group("Sprint", { tickets: [ticket] })
    return patch(`${w.project}/groups/${id}/tickets/remove`, {
      tickets: [ticket]
    })
  },
  "groups.complete": async (w) => {
    const id = await w.group("Sprint", { tickets: [await w.ticket()] })
    const groupId = await w.group("Next")
    return post(`${w.project}/groups/${id}/complete`, {
      destination: { kind: "sprint", groupId }
    })
  },
  ...Object.fromEntries(
    (["Org", "Project"] as const).flatMap((scope) => {
      const base = (w: World) =>
        `${scope === "Org" ? w.org : w.project}/library`
      return [
        ["blocks", "Block", block] as const,
        ["types", "Type", type] as const
      ].flatMap(([plural, kind, draft]) => [
        [
          `library.create${scope}${kind}`,
          async (w) => post(`${base(w)}/${plural}`, draft)
        ],
        [
          `library.update${scope}${kind}`,
          async (w) => {
            await w.post(`${base(w)}/${plural}`, draft)
            return patch(`${base(w)}/${plural}/${draft.key}`, {
              name: "Renamed"
            })
          }
        ],
        [
          `library.remove${scope}${kind}`,
          async (w) => {
            await w.post(`${base(w)}/${plural}`, draft)
            return remove(`${base(w)}/${plural}/${draft.key}`)
          }
        ]
      ])
    })
  ),
  "library.hideProjectBlock": async (w) => {
    await w.post(`${w.org}/library/blocks`, block)
    return post(`${w.project}/library/blocks/risk/hide`)
  },
  "library.hideProjectType": async (w) => {
    await w.post(`${w.org}/library/types`, type)
    return post(`${w.project}/library/types/spike/hide`)
  },
  "views.create": async (w) =>
    post(`${w.project}/views`, { name: "Shared", settings: viewSettings }),
  "views.update": async (w) =>
    patch(`${w.project}/views/${await sharedView(w)}`, { name: "Renamed" }),
  "views.remove": async (w) =>
    remove(`${w.project}/views/${await sharedView(w)}`),
  "views.reorder": async (w) =>
    patch(`${w.project}/views/${await sharedView(w)}/order`, {
      orderKey: "a5"
    })
} satisfies Readonly<Record<string, Case>>
