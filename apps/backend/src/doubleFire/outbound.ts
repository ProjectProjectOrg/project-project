// @effect-diagnostics-next-line nodeBuiltinImport:off
import { createHash } from "node:crypto"

import * as Predicate from "effect/Predicate"

import type { Json } from "./harness"

let mails: ReadonlyArray<string> = []

export const recordMail = (to: string) => {
  mails = [...mails, to]
}

type Reply = Readonly<{ status?: number; json?: unknown }>
type Sent = Readonly<{
  method: string
  url: URL
  path: string
  text: string
  body: Readonly<Record<string, Json>>
}>

const parseBody = (text: string) => {
  try {
    const value: Sent["body"] | null = JSON.parse(text)
    return value ?? {}
  } catch {
    return Object.fromEntries(new URLSearchParams(text))
  }
}

const textOf = (value: Json | undefined, fallback: string) =>
  Predicate.isString(value) ? value : fallback

const xml = (body: string) =>
  new Response(body, { headers: { "content-type": "application/xml" } })

const notServing = async (_request: Request) =>
  new Response(null, { status: 503 })

export const t3Url = "http://127.0.0.1:9/mcp"
const t3 = "http://127.0.0.1:9"

export const startOutbound = async (gitHubState: string) => {
  let effects: ReadonlyArray<string> = []
  let everhourHooks: ReadonlyArray<string> = []
  const record = (effect: string) => {
    effects = [...effects, effect]
  }
  const objects = new Map<
    string,
    Readonly<{ type: string; body: Uint8Array }>
  >()
  let ids = 1000
  let timer: Readonly<{ id: string; task: string }> | null = null
  const threads = new Map<string, string>()

  const nextId = () => String(++ids)
  const everhour = ({ method, path, body }: Sent) => {
    const entry = (seconds: number) => ({
      id: ++ids,
      task: { id: textOf(body.task, timer?.task ?? "task") },
      user: 1,
      time: seconds,
      date: "2026-12-29",
      comment: null,
      history: [{ id: ++ids, time: seconds, previousTime: 0 }]
    })
    if (path === "/users/me")
      return { json: { id: 1, name: "Everhour", email: "e@example.test" } }
    if (path === "/team/users") return { json: [{ id: 1 }] }
    if (path === "/timers" && method === "POST") {
      timer = { id: nextId(), task: textOf(body.task, "") }
      return {
        json: {
          id: timer.id,
          status: "active",
          task: { id: timer.task },
          user: { id: 1 },
          startedAt: "2026-12-29 10:00:00"
        }
      }
    }
    if (path === "/timers/current" && method === "GET")
      return {
        json:
          timer === null
            ? { status: "stopped" }
            : { status: "active", task: { id: timer.task } }
      }
    if (path === "/timers/current") {
      if (timer === null) return { status: 404, json: {} }
      const stopped = { taskTime: entry(60) }
      timer = null
      return { json: stopped }
    }
    if (path === "/time") return { json: entry(Number(body.time)) }
    if (path === "/hooks")
      everhourHooks = [...everhourHooks, textOf(body.targetUrl, "")]
    if (path === "/hooks") return { json: { id: nextId() } }
    const named = {
      name: textOf(body.name, "Existing"),
      status: body.status ?? "open"
    }
    if (method === "GET")
      return {
        json: { ...named, id: path.split("/")[2], type: "board", users: [1] }
      }
    if (method === "PUT")
      return {
        json: { ...named, id: path.split("/")[2], type: "board", users: [1] }
      }
    if (method === "DELETE") return { status: 204 }
    return { json: { ...named, id: nextId(), type: "board", users: [1] } }
  }

  const slack = ({ path, body }: Sent) => {
    const channel = {
      id: "C0000000001",
      name: "general",
      is_member: true,
      is_archived: false
    }
    switch (path.split("/").at(-1)) {
      case "auth.test":
        return {
          json: {
            ok: true,
            team_id: `T${slackTeam}`,
            team: "Team",
            user_id: "U1",
            bot_id: "B1"
          }
        }
      case "bots.info":
        return { json: { ok: true, bot: { app_id: `A${slackTeam}` } } }
      case "apps.connections.open":
        return { json: { ok: true, url: "wss://slack.invalid/socket" } }
      case "conversations.info":
        return { json: { ok: true, channel } }
      case "openid.connect.token":
        return {
          json: { ok: true, access_token: `xoxp-${textOf(body.code, "")}` }
        }
      case "openid.connect.userInfo":
        return {
          json: {
            ok: true,
            sub: "U1",
            "https://slack.com/user_id": "U1",
            "https://slack.com/team_id": `T${slackTeam}`,
            name: "Slack"
          }
        }
      default:
        return { json: { ok: true, channels: [channel] } }
    }
  }
  let slackTeam = 0

  const figma = ({ path, method }: Sent) => {
    if (path === "/v1/me")
      return { json: { id: "f1", handle: "figma", email: "f@example.test" } }
    if (path.startsWith("/v1/oauth"))
      return {
        json: {
          access_token: `access-${++ids}`,
          refresh_token: `refresh-${++ids}`,
          expires_in: 3600,
          user_id: "f1",
          user_id_string: "f1"
        }
      }
    if (path === "/v1/dev_resources" && method === "POST")
      return {
        json: { links_created: [{ id: `dev-${++ids}` }], errors: [] }
      }
    if (path.endsWith("/nodes"))
      return { json: { nodes: { "1:2": { document: { name: "Frame" } } } } }
    return {
      json: { name: "File", lastModified: null, thumbnailUrl: null, images: {} }
    }
  }

  const t3code = ({ path, body, text }: Sent) => {
    if (path.startsWith("/.well-known/oauth-protected-resource"))
      return { json: { resource: t3Url, authorization_servers: [t3] } }
    if (path.startsWith("/.well-known/"))
      return {
        json: {
          issuer: t3,
          authorization_endpoint: `${t3}/authorize`,
          token_endpoint: `${t3}/token`,
          registration_endpoint: `${t3}/register`,
          revocation_endpoint: `${t3}/revoke`,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"]
        }
      }
    if (path === "/register")
      return {
        status: 201,
        json: {
          client_id: "t3-client",
          redirect_uris: ["http://localhost:3000/callback"]
        }
      }
    if (path === "/token")
      return {
        json: {
          access_token: `t3-${++ids}`,
          token_type: "Bearer",
          expires_in: 86_400,
          scope: "orchestration:read orchestration:operate"
        }
      }
    if (path === "/revoke") return { json: {} }
    const {
      params
    }: Readonly<{
      params?: Readonly<{
        name?: string
        arguments?: Readonly<{ clientRequestId?: string }>
      }>
    }> = text.startsWith("{") ? JSON.parse(text) : {}
    const launch = () => {
      const key = params?.arguments?.clientRequestId ?? ""
      const threadId = threads.get(key) ?? `thread-${++ids}`
      if (!threads.has(key)) record(`t3 thread ${key}`)
      threads.set(key, threadId)
      return { threadId, link: `${t3}/threads/${threadId}` }
    }
    const structuredContent =
      params?.name === "t3_thread_launch"
        ? launch()
        : {
            environmentId: "env",
            label: "Laptop",
            projects: [],
            links: [],
            providers: []
          }
    return {
      json: {
        jsonrpc: "2.0",
        id: body.id,
        result: { resultType: "complete", content: [], structuredContent }
      }
    }
  }

  const providers = new Map<string, (sent: Sent) => Reply>(
    Object.entries({
      "api.everhour.com": everhour,
      "slack.com": slack,
      "api.figma.com": figma,
      "127.0.0.1:9": t3code,
      "feedback.example.test": () => ({ status: 204 })
    })
  )

  const storage = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const { pathname, searchParams } = new URL(request.url)
      if (request.method === "PUT") {
        const body = new Uint8Array(await request.arrayBuffer())
        const type = request.headers.get("content-type") ?? ""
        record(
          `PUT object ${pathname} ${type} ${Buffer.from(body).toString("latin1")}`
        )
        objects.set(pathname, {
          type,
          body
        })
        return new Response(null, { headers: { etag: etagOf(body) } })
      }
      if (request.method === "DELETE") {
        record(`DELETE object ${pathname}`)
        objects.delete(pathname)
        return new Response(null, { status: 204 })
      }
      if (searchParams.has("list-type"))
        return xml(
          `<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>`
        )
      if (/^\/[^/]+\/?$/.test(pathname)) return new Response(null)
      const found = objects.get(pathname)
      if (!found) return new Response(null, { status: 404 })
      return new Response(
        request.method === "HEAD"
          ? null
          : new Blob([Uint8Array.from(found.body)]),
        {
          headers: {
            etag: etagOf(found.body),
            "content-type": found.type,
            "content-length": String(found.body.byteLength)
          }
        }
      )
    }
  })
  const storageUrl = `http://127.0.0.1:${storage.port}`

  let self = notServing
  const realFetch = globalThis.fetch
  const readOnly =
    /oauth|token|register|users\/me|auth\.test|\.info|connections\.open|well-known|t3_environment/
  const fakeFetch = async (
    input: string | URL | Request,
    init?: RequestInit
  ) => {
    const request =
      input instanceof Request
        ? new Request(input, init)
        : new Request(String(input), init)
    const url = new URL(request.url)
    // @effect-diagnostics-next-line globalFetch:off
    if (url.origin === storageUrl) return realFetch(request)
    if (url.host === "localhost:3000") return self(request)
    const provider = providers.get(url.host)
    if (!provider) throw new Error(`Unexpected outbound request to ${url.host}`)
    const text = await request.text()
    const path = url.pathname.replace(/^\/api\//, "/")
    const sent = {
      method: request.method,
      url,
      path,
      text,
      body: parseBody(text)
    }
    if (
      request.method !== "GET" &&
      url.host !== "127.0.0.1:9" &&
      !readOnly.test(url.pathname)
    )
      record(`${request.method} ${url.host}${path} ${text}`)
    const reply = provider(sent)
    return reply.json === undefined
      ? new Response(null, { status: reply.status ?? 200 })
      : Response.json(reply.json, { status: reply.status ?? 200 })
  }
  globalThis.fetch = Object.assign(fakeFetch, {
    preconnect: realFetch.preconnect
  })

  return {
    env: {
      GITHUB_FAKE_STATE: gitHubState,
      T3CODE_ALLOW_LOCAL_ADDRESSES: "true",
      FIGMA_CLIENT_ID: "figma",
      FIGMA_CLIENT_SECRET: "figma",
      FEEDBACK_INTAKE_ENABLED: "true",
      FEEDBACK_INTAKE_ORG: "intake",
      FEEDBACK_TARGET_URL: "https://feedback.example.test"
    },
    storageUrl,
    serveSelf: (handler: typeof self) => {
      self = handler
    },
    endEverhourTimer: () => {
      timer = null
    },
    lastEverhourHook: () => new URL(everhourHooks.at(-1) ?? "").pathname,
    nextSlackTeam: () => {
      slackTeam += 1
    },
    effects: () => [
      ...effects,
      ...mails.map((to) => `mail ${to}`),
      ...[...objects.keys()].map((key) => `object ${key}`)
    ],
    stop: async () => {
      globalThis.fetch = realFetch
      await storage.stop(true)
    }
  }
}

const etagOf = (body: Uint8Array) =>
  `"${createHash("md5").update(body).digest("hex")}"`
