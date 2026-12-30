// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { createHmac } from "node:crypto"

import * as Predicate from "effect/Predicate"

import { png } from "./endpointCases"
import type { Case } from "./fire"
import type { Json } from "./harness"
import {
  get,
  gitHubApp,
  gitHubRepo,
  jiraProfile,
  slackOrg,
  startTimer,
  stateFrom,
  t3Profile,
  webhookSecret
} from "./integrationCases"
import { mcpCreateTicket } from "./toolCases"
import type { World } from "./world"

const visit = (path: string) => ({ method: "GET", path })

const delivery = (event: string, payload: Readonly<Record<string, Json>>) => {
  const body = JSON.stringify({ installation: { id: 1 }, ...payload })
  return {
    method: "POST",
    path: "/api/integrations/github/webhook",
    body: new TextEncoder().encode(body),
    headers: {
      "content-type": "application/json",
      "x-github-event": event,
      "x-github-delivery": randomUUID(),
      "x-hub-signature-256": `sha256=${createHmac("sha256", webhookSecret).update(body).digest("hex")}`
    }
  }
}

const repository = (w: World) => ({
  id: 100,
  name: "repo",
  owner: { login: w.tag },
  default_branch: "main"
})

const webhook =
  (event: string, payload: (w: World) => Readonly<Record<string, Json>>) =>
  async (w: World) => {
    await gitHubRepo(w)
    await w.post(`${w.project}/tickets/${await w.ticket()}/attach-branch`, {
      name: "feat/AL-1-work"
    })
    return delivery(event, { repository: repository(w), ...payload(w) })
  }

const pullRequest = (action: string, merged: boolean) => ({
  action,
  number: 7,
  pull_request: {
    title: "AL-1 work",
    body: "Closes AL-1",
    state: merged ? "closed" : "open",
    merged,
    draft: false,
    updated_at: "2026-12-29T10:00:00Z",
    merged_at: merged ? "2026-12-29T10:00:00Z" : null,
    head: { ref: "feat/AL-1-work", repo: { id: 100 } },
    base: { ref: "main" }
  }
})

const installState = async (w: World) =>
  stateFrom(
    w.idOf(
      await w.post(`${w.org}/integrations/github/install/start`, {
        appId: await gitHubApp(w)
      }),
      "installUrl"
    )
  )

const auth = (path: string, body: Json) => ({
  method: "POST",
  path: `/api/auth/${path}`,
  body,
  headers: { origin: "http://localhost:3000" }
})

export const routeCases = {
  "github webhook pull_request opened": webhook("pull_request", () =>
    pullRequest("opened", false)
  ),
  "github webhook pull_request merged": webhook("pull_request", () =>
    pullRequest("closed", true)
  ),
  "github webhook create": async (w) => {
    await gitHubRepo(w)
    await w.ticket()
    return delivery("create", {
      repository: repository(w),
      ref: "feat/AL-1-work",
      ref_type: "branch"
    })
  },
  "github webhook delete": webhook("delete", () => ({
    ref: "feat/AL-1-work",
    ref_type: "branch"
  })),
  "github webhook check_suite": webhook("check_suite", () => ({
    action: "completed",
    check_suite: {
      head_branch: "feat/AL-1-work",
      head_sha: "a".repeat(40),
      status: "completed",
      conclusion: "success",
      updated_at: "2026-12-29T10:00:00Z"
    }
  })),
  "github webhook status": webhook("status", () => ({
    sha: "a".repeat(40),
    state: "success",
    updated_at: "2026-12-29T10:00:00Z",
    branches: [{ name: "feat/AL-1-work", commit: { sha: "a".repeat(40) } }]
  })),
  "github webhook repository renamed": webhook("repository", (w) => ({
    action: "renamed",
    repository: { ...repository(w), name: "renamed" }
  })),
  "github webhook repository deleted": webhook("repository", () => ({
    action: "deleted"
  })),
  "github webhook installation_repositories removed": webhook(
    "installation_repositories",
    () => ({ action: "removed", repositories_removed: [{ id: 100 }] })
  ),
  "github webhook installation deleted": webhook("installation", () => ({
    action: "deleted"
  })),
  "github webhook installation suspended": webhook("installation", () => ({
    action: "suspend"
  })),
  "github setup": async (w) =>
    visit(
      `/api/integrations/github/setup?state=${await installState(w)}&installation_id=1`
    ),
  "github callback": async (w) => {
    const state = await installState(w)
    await get(
      w,
      `/api/integrations/github/setup?state=${state}&installation_id=1`
    )
    return visit(
      `/api/integrations/github/callback?state=${state}&code=${w.tag}`
    )
  },
  "github manifest": async (w) => {
    const action = w.idOf(
      await w.post(`${w.org}/integrations/github/apps/manifest`, {}),
      "action"
    )
    return visit(
      `/api/integrations/github/manifest?state=${stateFrom(action)}&code=${w.tag}`
    )
  },
  "everhour webhook time": async (w) => {
    await w.ok(await startTimer(w))
    const { rows } = await w.sql(
      "select everhour_task_id from everhour_active_timer where user_id=$1",
      [w.owner]
    )
    w.app.outbound.endEverhourTimer()
    return {
      method: "POST",
      path: w.app.outbound.lastEverhourHook(),
      body: {
        event: "api:time:updated",
        payload: {
          data: {
            id: 77,
            task: { id: rows[0].everhour_task_id },
            user: 1,
            time: 60,
            date: "2026-12-29",
            history: [{ id: 78, time: 60, previousTime: 0 }]
          }
        }
      }
    }
  },
  "figma oauth start": async () => visit("/api/integrations/figma/oauth/start"),
  "figma oauth callback": async (w) => {
    const url = await get(w, "/api/integrations/figma/oauth/start")
    return visit(
      `/api/integrations/figma/oauth/callback?code=code&state=${stateFrom(url)}`
    )
  },
  "slack oauth start": async (w) => {
    await slackOrg(w)
    return visit(`/api/integrations/slack/oauth/start?orgSlug=${w.tag}`)
  },
  "slack oauth callback": async (w) => {
    await slackOrg(w)
    const url = await get(
      w,
      `/api/integrations/slack/oauth/start?orgSlug=${w.tag}`
    )
    return visit(
      `/api/integrations/slack/oauth/callback?code=${w.tag}&state=${stateFrom(url)}`
    )
  },
  "slack oauth form callback": async () => ({
    method: "POST",
    path: "/api/integrations/slack/oauth/callback",
    body: new TextEncoder().encode("code=code&state=state"),
    headers: { "content-type": "application/x-www-form-urlencoded" }
  }),
  "jira oauth start": async () =>
    visit("/api/integrations/jira/oauth/start?returnPath=/settings/profile"),
  "jira oauth callback": async (w) => visit(await jiraProfile(w)),
  "t3code oauth callback": async (w) => visit(await t3Profile(w)),
  "attachment upload": async (w) => {
    await w.storage()
    const ticketId = await w.ticket()
    const { toolCases } = await import("./toolCases")
    const prepare = await toolCases["tool prepare_ticket_attachment"](w)
    if (Predicate.isFunction(prepare)) throw new Error("Unexpected fire")
    const prepared = await w.ok({
      ...prepare,
      body: {
        orgSlug: w.tag,
        projectSlug: "alpha",
        ticketId,
        filename: "dot.png",
        contentType: "image/png"
      }
    })
    const { pathname, search } = new URL(w.idOf(prepared, "uploadUrl"))
    return {
      method: "POST",
      path: `${pathname}${search}`,
      body: png,
      headers: { "content-type": "image/png" }
    }
  },
  "auth sign-in magic link": async (w) =>
    auth("sign-in/magic-link", {
      email: w.email(w.owner),
      callbackURL: "/"
    }),
  "auth sign-out": async () => auth("sign-out", {}),
  "auth unlink account": async (w) => {
    for (const provider of ["github", "google"])
      await w.sql(
        "insert into account (id,account_id,provider_id,user_id,updated_at) values ($1,$1,$2,$3,now())",
        [`${w.owner}-${provider}`, provider, w.owner]
      )
    return auth("unlink-account", {
      providerId: "github",
      accountId: `${w.owner}-github`
    })
  },
  "mcp create_ticket": mcpCreateTicket
} satisfies Readonly<Record<string, Case>>
