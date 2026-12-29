import { cliOAuthClient, Tools } from "@pp/shared"
import { Tool } from "effect/ai"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"

import { AuthInstance } from "../auth/config"
import { inboxEntry } from "./endpointCases"
import type { Case } from "./fire"
import type { Json } from "./harness"
import { gitHubRepo } from "./integrationCases"
import type { World } from "./world"

const bearer = (w: World, user: string, audience: "tools" | "mcp") =>
  w.app.run(
    Effect.gen(function* () {
      const { auth, mcpResource, toolsResource } = yield* AuthInstance
      const now = yield* Clock.currentTimeMillis
      const client = audience === "tools" ? cliOAuthClient.id : w.tag
      yield* Effect.promise(() =>
        w.sql(
          "insert into oauth_client (id,client_id,name,redirect_uris,created_at) values ($1,$1,$1,array['http://localhost/callback'],now()) on conflict do nothing",
          [client]
        )
      )
      yield* Effect.promise(() =>
        w.sql(
          "insert into oauth_provider_consent (id,client_id,user_id,scopes,created_at,updated_at) values ($1,$2,$3,array['openid'],now(),now())",
          [`${w.tag}-${audience}`, client, user]
        )
      )
      const { token } = yield* Effect.promise(() =>
        auth.api.signJWT({
          body: {
            payload: {
              sub: user,
              client_id: client,
              pp_consent_ids: [`${w.tag}-${audience}`],
              aud: audience === "tools" ? toolsResource : mcpResource,
              iss: "http://localhost:3000/api/auth",
              exp: Math.floor(now / 1000) + 3600
            }
          }
        })
      )
      return { authorization: `Bearer ${token}` }
    })
  )

type Args = Readonly<Record<string, Json>>

const tool =
  (
    name: string,
    args: (w: World) => Promise<Args>,
    as: "owner" | "dev" = "owner"
  ) =>
  async (w: World) => {
    const headers = await bearer(w, w[as], "tools")
    const body = { ...scope(w, name), ...(await args(w)) }
    return {
      method: "POST",
      path: `/api/v1/tools/${name}`,
      body,
      headers,
      as: w[as]
    }
  }

const scope = (w: World, name: string) => {
  const args: Args = name.includes("inbox")
    ? { orgSlug: w.tag }
    : { orgSlug: w.tag, projectSlug: "alpha" }
  return args
}

const branched = async (w: World) => {
  await gitHubRepo(w)
  const id = await w.ticket()
  await w.post(`${w.project}/tickets/${id}/attach-branch`, {
    name: "feat/AL-1-work"
  })
  return id
}

const args = {
  sync_git_state: [async (w) => ({ ticketId: await branched(w) })],
  create_doc: [async () => ({ title: "Doc", content: "Body" })],
  update_doc: [
    async (w) => ({
      id: await w.doc(),
      edits: [{ kind: "append", text: "More" }]
    })
  ],
  move_doc: [
    async (w) => ({ id: await w.doc(), parentId: await w.doc("Parent") })
  ],
  create_ticket: [async () => ({ title: "Ticket" })],
  update_ticket: [
    async (w) => ({
      id: await w.ticket("Ticket", { body: "Text" }),
      edits: [{ kind: "append", text: "More" }]
    })
  ],
  archive_ticket: [async (w) => ({ id: await w.ticket(), reason: "Old" })],
  restore_ticket: [
    async (w) => {
      const id = await w.ticket()
      await w.post(`${w.project}/tickets/${id}/archive`, {})
      return { id }
    }
  ],
  mark_ticket: [
    async (w) => ({
      id: await w.ticket(),
      kind: "related",
      target: await w.ticket()
    })
  ],
  unmark_ticket: [
    async (w) => {
      const id = await w.ticket()
      const mark = { kind: "related", target: await w.ticket() }
      await w.post(`${w.project}/tickets/${id}/mark`, mark)
      return { id, ...mark }
    }
  ],
  subscribe_ticket: [async (w) => ({ id: await w.ticket() }), "dev"],
  unsubscribe_ticket: [async (w) => ({ id: await w.ticket() })],
  move_ticket: [
    async (w) => {
      await w.secondProject()
      return { id: await w.ticket(), toProject: "beta" }
    }
  ],
  prepare_ticket_attachment: [
    async (w) => {
      await w.storage()
      return {
        ticketId: await w.ticket(),
        filename: "dot.png",
        contentType: "image/png"
      }
    }
  ],
  create_comment: [
    async (w) => ({ ticketId: await w.ticket(), body: "Comment" })
  ],
  resolve_comment: [
    async (w) => {
      const ticketId = await w.ticket()
      const commentId = w.idOf(
        await w.post(`${w.project}/tickets/${ticketId}/comments`, {
          body: "Comment"
        })
      )
      return { ticketId, commentId, resolved: true }
    }
  ],
  attach_branch: [
    async (w) => {
      await gitHubRepo(w)
      return { id: await w.ticket(), name: "feat/AL-1-work" }
    }
  ],
  stack_branch: [
    async (w) => ({ id: await branched(w), name: "feat/AL-1-more" })
  ],
  unstack_branch: [
    async (w) => {
      const id = await branched(w)
      await w.post(`${w.project}/tickets/${id}/stacked-branches`, {
        name: "feat/AL-1-more"
      })
      return { id, name: "feat/AL-1-more" }
    }
  ],
  create_sprint: [
    async (w) => ({ name: "Sprint", tickets: [await w.ticket()] })
  ],
  update_sprint: [async (w) => ({ id: await w.group(), name: "Renamed" })],
  complete_sprint: [
    async (w) => ({
      id: await w.group("Sprint", { tickets: [await w.ticket()] }),
      destination: { kind: "backlog" }
    })
  ],
  rebuild_ticket_index: [
    async (w) => {
      await w.ticket()
      await w.sql("delete from ticket_index where organization_id=$1", [w.tag])
      return {}
    }
  ],
  add_tickets_to_group: [
    async (w) => ({ groupId: await w.group(), ticketIds: [await w.ticket()] })
  ],
  read_inbox_entry: [
    async (w) => {
      const { id, revision } = await inboxEntry(w)
      return { id, revision }
    },
    "dev"
  ],
  unread_inbox_entry: [
    async (w) => {
      const { id, revision } = await inboxEntry(w)
      await w.ok({
        method: "PUT",
        path: `${w.org}/inbox/entries/${id}/read`,
        body: { revision },
        as: w.dev
      })
      return { id }
    },
    "dev"
  ],
  delete_inbox_entry: [
    async (w) => {
      const { id, revision } = await inboxEntry(w)
      return { id, revision }
    },
    "dev"
  ],
  read_all_inbox: [
    async (w) => {
      await inboxEntry(w)
      return { upTo: DateTime.formatIso(DateTime.nowUnsafe()) }
    },
    "dev"
  ]
} satisfies Readonly<
  Record<string, readonly [(w: World) => Promise<Args>, ("owner" | "dev")?]>
>

export const toolCases: Readonly<Record<string, Case>> = Object.fromEntries(
  Object.entries(args).map(([name, [make, as]]) => [
    `tool ${name}`,
    tool(name, make, as)
  ])
)

export const writeTools = Object.values(Tools.tools).flatMap((found) =>
  Context.get(found.annotations, Tool.Readonly) ? [] : [`tool ${found.name}`]
)

export const mcpCreateTicket: Case = async (w) => ({
  method: "POST",
  path: "/mcp",
  headers: {
    ...(await bearer(w, w.owner, "mcp")),
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": "tools/call",
    "mcp-name": "create_ticket"
  },
  body: {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: "create_ticket",
      arguments: { orgSlug: w.tag, projectSlug: "alpha", title: "Ticket" },
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
        "io.modelcontextprotocol/clientCapabilities": {}
      }
    }
  }
})
