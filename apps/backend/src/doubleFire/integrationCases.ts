// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { setTimeout as sleep } from "node:timers/promises"

import * as GitHubApps from "@pp/integration-github/GitHubApps"
import { cliOAuthClient } from "@pp/shared"
import * as Effect from "effect/Effect"

import { patch, png, post, put, remove } from "./endpointCases"
import type { Case } from "./fire"
import type { Call } from "./harness"
import { t3Url } from "./outbound"
import type { World } from "./world"

export const webhookSecret = "webhook-secret"

export const gitHubApp = async (w: World) => {
  await w.sql("delete from organization_github_app")
  await w.sql("delete from organization_integration where provider='github'")
  await w.sql("delete from github_pull_request")
  await w.sql("delete from github_pull_request_reconciliation")
  await w.app.setGitHubRepo(w.tag)
  const app = await w.app.run(
    Effect.flatMap(GitHubApps.GitHubApps, (apps) =>
      apps.create(w.tag, {
        githubAppId: w.tag,
        slug: w.tag,
        name: w.tag,
        ownerLogin: w.tag,
        clientId: w.tag,
        privateKey: "key",
        clientSecret: "secret",
        webhookSecret
      })
    )
  )
  return app.id
}

export const gitHubInstallation = async (w: World) => {
  const appId = await gitHubApp(w)
  const id = randomUUID()
  await w.sql(
    "insert into organization_integration (id,organization_id,provider,status) values ($1,$2,'github','active')",
    [id, w.tag]
  )
  await w.sql(
    `insert into organization_github_integration
      (organization_integration_id,github_app_id,installation_id,github_account_id,github_account_login,github_account_type)
     values ($1,$2,'1',$3,$3,'Organization')`,
    [id, appId, w.tag]
  )
  return { appId, id }
}

export const gitHubRepo = async (w: World) => {
  const { id } = await gitHubInstallation(w)
  await w.post(`${w.project}/github`, {
    repoId: "100",
    repoOwner: w.tag,
    repoName: "repo",
    installationId: id
  })
  for (const user of [w.owner, w.dev])
    await w.sql(
      `insert into account (id,account_id,provider_id,user_id,access_token,scope,updated_at)
       values ($1,$1,'github',$2,'token','repo',now())`,
      [`${user}-github`, user]
    )
  return id
}

export const stateFrom = (url: string) =>
  new URL(url).searchParams.get("state") ?? ""

export const everhourProfile = (w: World) =>
  w.put("/api/integrations/everhour/profile", { apiKey: "key" })

export const everhourProject = async (w: World) => {
  await everhourProfile(w)
  await w.post(`${w.project}/integrations/everhour/connect`)
}

export const sprintTicket = async (w: World) => {
  const ticket = await w.ticket()
  const group = await w.group("Sprint", {
    tickets: [ticket],
    startsAt: "2026-01-01T00:00:00.000Z",
    endsAt: "2027-12-31T00:00:00.000Z"
  })
  return { ticket, group }
}

export const startTimer = async (w: World) => {
  const { ticket } = await sprintTicket(w)
  await everhourProject(w)
  return post(`${w.project}/tickets/${ticket}/everhour/timer/start`, {
    workTypeKey: "development"
  })
}

const everhour = (call: (w: World) => ReturnType<Case>) => async (w: World) => {
  await everhourProject(w)
  return call(w)
}

const slackCredentials = {
  botToken: "xoxb-token",
  appToken: "xapp-token",
  clientId: "1.2",
  clientSecret: "secret"
}

export const slackOrg = async (w: World) => {
  w.app.outbound.nextSlackTeam()
  await w.put(`${w.org}/integrations/slack`, slackCredentials)
}

const slackSettings = {
  channelId: "C0000000001",
  events: ["ticket_created", "ticket_completed"]
}

export const slackProject = async (w: World) => {
  await slackOrg(w)
  await w.put(`${w.project}/integrations/slack`, slackSettings)
}

export const t3Profile = async (w: World) => {
  const url = w.idOf(
    await w.post("/api/integrations/t3code/connect", { mcpUrl: t3Url }),
    "authorizeUrl"
  )
  return `/api/integrations/t3code/oauth/callback?code=code&state=${stateFrom(url)}&iss=${encodeURIComponent(new URL(t3Url).origin)}`
}

export const get = async (w: World, path: string) => {
  const reply = await w.app.send({ method: "GET", path, as: w.owner })
  if (reply.status >= 400 || reply.location?.includes("rror="))
    throw new Error(
      `Setup GET ${path}: ${reply.status} ${reply.location} ${reply.text}`
    )
  return reply.location ?? ""
}

const t3Connected = async (w: World) => {
  await get(w, await t3Profile(w))
}

const t3Project = { environmentId: "env", id: "project", title: "Project" }

export const jiraProfile = async (w: World) => {
  const url = await get(
    w,
    "/api/integrations/jira/oauth/start?returnPath=/settings/profile"
  )
  return `/api/integrations/jira/oauth/callback?code=valid&state=${stateFrom(url)}`
}

const jiraSource = () => ({
  requestId: randomUUID(),
  cloudId: "fixture-cloud-1",
  projectId: "10000"
})

const jiraScan = async (w: World) => {
  await w.storage()
  await get(w, await jiraProfile(w))
  const id = w.idOf(await w.post(`${w.org}/jira-migrations`, jiraSource()))
  return { id, path: `${w.org}/jira-migrations/${id}` }
}

export const jiraAt = async (w: World, path: string, status: string) => {
  for (let attempt = 0; attempt < 600; attempt++) {
    const { text } = await w.app.send({ method: "GET", path, as: w.owner })
    const found = JSON.parse(text)
    if (found.status === status) return found
    if (found.status === "failed") throw new Error(text.slice(0, 500))
    await sleep(50)
  }
  throw new Error(`Jira migration never reached ${status}`)
}

const untilJira = (w: World, call: Call, status: string) => async () => {
  const reply = await w.app.send({ ...call, as: w.owner })
  if (reply.status < 400)
    await jiraAt(
      w,
      `${w.org}/jira-migrations/${JSON.parse(reply.text).id}`,
      status
    )
  return reply
}

export const jiraScanned = async (w: World) => {
  const { path } = await jiraScan(w)
  return jiraAt(w, path, "needs_configuration")
}

const jiraConfiguration = (requirements: ReturnType<typeof JSON.parse>) => ({
  destination: { name: "Imported", slug: "imported", key: "IM" },
  identities: requirements.identities.map(
    ({ jiraAccountId }: Readonly<{ jiraAccountId: string }>) => ({
      jiraAccountId,
      projectProjectUserId: null
    })
  ),
  statuses: requirements.statuses.map(
    ({ jiraStatusId }: Readonly<{ jiraStatusId: string }>) => ({
      jiraStatusId,
      projectStatusSlug: "todo"
    })
  ),
  issueTypes: requirements.issueTypes.map(
    ({ jiraIssueTypeId }: Readonly<{ jiraIssueTypeId: string }>) => ({
      jiraIssueTypeId,
      projectType: null
    })
  ),
  priorities: requirements.priorities.map(
    ({ jiraPriorityId }: Readonly<{ jiraPriorityId: string }>) => ({
      jiraPriorityId,
      projectPriority: "med"
    })
  ),
  tags: requirements.tags.map((tag: Readonly<{ source: unknown }>) => ({
    source: tag.source,
    destinationTagName: "imported",
    skipped: true
  })),
  activeFutureSprintChoices: requirements.activeFutureSprintChoices.map(
    ({ jiraIssueId }: Readonly<{ jiraIssueId: string }>) => ({
      jiraIssueId,
      jiraSprintId: null
    })
  ),
  restrictedContent: { policy: "exclude" },
  skippedAttachmentIds: [],
  attachmentSkipsAccepted: true
})

const jiraConfigure = async (w: World) => {
  const { path } = await jiraScan(w)
  const detail = await jiraAt(w, path, "needs_configuration")
  return {
    path,
    call: put(`${path}/configuration`, {
      expectedRevision: detail.revision,
      configuration: jiraConfiguration(detail.requirements)
    })
  }
}

const form = (parts: Readonly<Record<string, string | File>>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(parts)) data.append(key, value)
  return data
}

const importUpload = async (w: World) => {
  await w.storage()
  await w.ticket()
  return {
    method: "POST",
    path: `${w.org}/project-imports`,
    body: await w.app.download(`${w.project}/export`, w.owner),
    headers: { "content-type": "application/gzip" }
  }
}

export const uploadImport = async (w: World) =>
  w.idOf(await w.ok(await importUpload(w)))

const intakeReport = (id: string) => ({
  method: "POST",
  path: "/api/feedback/intake",
  body: form({
    report: JSON.stringify({
      id,
      kind: "bug",
      title: "Report",
      description: "Broken",
      reporter: { name: "Reporter", email: "reporter@example.test" },
      instance: { url: "https://instance.example.test", version: null },
      context: { route: "/", userAgent: null },
      attachments: [],
      submittedAt: "2026-12-29T10:00:00.000Z"
    })
  })
})

const userCode = async (w: World) => {
  const code = await w.ok({
    method: "POST",
    path: "/api/auth/device/code",
    body: new TextEncoder().encode(
      new URLSearchParams({
        client_id: cliOAuthClient.id,
        scope: "openid profile email offline_access",
        resource: `http://localhost:3000${cliOAuthClient.resourcePath}`
      }).toString()
    ),
    headers: { "content-type": "application/x-www-form-urlencoded" }
  })
  const userCode = w.idOf(code, "user_code")
  await w.ok({
    method: "GET",
    path: `/api/auth/device?user_code=${userCode}`
  })
  return userCode
}

const consentQuery = async (w: World) => {
  await w.sql(
    `insert into oauth_client (id,client_id,name,redirect_uris,token_endpoint_auth_method,grant_types,response_types,require_pkce,scopes,created_at)
     values ($1,$1,$1,array['http://127.0.0.1:15998/callback'],'none',array['authorization_code'],array['code'],true,array['openid'],now())`,
    [w.tag]
  )
  const { search } = new URL(
    await get(
      w,
      `/api/auth/oauth2/authorize?${String(
        new URLSearchParams({
          client_id: w.tag,
          redirect_uri: "http://127.0.0.1:15998/callback",
          response_type: "code",
          scope: "openid",
          state: "state",
          code_challenge_method: "S256",
          code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        })
      )}`
    ),
    "http://localhost:3000"
  )
  return search.slice(1)
}

const admin = async (w: World) => {
  await w.sql(
    `insert into "user" (id,name,email,email_verified) values ('admin','admin','admin@example.test',true) on conflict do nothing`
  )
  return "admin"
}

export const integrationCases = {
  "projects.startGithubAppManifest": async (w) =>
    post(`${w.org}/integrations/github/apps/manifest`, {}),
  "projects.deleteGithubApp": async (w) =>
    remove(
      `${w.org}/integrations/github/apps/${(await gitHubInstallation(w)).appId}`
    ),
  "projects.updateGithubInstallation": async (w) =>
    patch(
      `${w.org}/integrations/github/installations/${(await gitHubInstallation(w)).id}`,
      { projectAccess: "selected", projectSlugs: ["alpha"] }
    ),
  "projects.deleteGithubInstallation": async (w) =>
    remove(`${w.org}/integrations/github/installations/${await gitHubRepo(w)}`),
  "projects.startGithubInstall": async (w) =>
    post(`${w.org}/integrations/github/install/start`, {
      appId: await gitHubApp(w)
    }),
  "projects.chooseGithubInstallation": async (w) => {
    const started = await w.post(`${w.org}/integrations/github/install/start`, {
      appId: await gitHubApp(w)
    })
    const state = stateFrom(w.idOf(started, "installUrl"))
    await get(
      w,
      `/api/integrations/github/callback?code=${w.tag}&state=${state}`
    )
    return post(`${w.org}/integrations/github/install/choose`, {
      state,
      installationId: "1"
    })
  },
  "projects.connectGithub": async (w) => {
    const { id } = await gitHubInstallation(w)
    return post(`${w.project}/github`, {
      repoId: "100",
      repoOwner: w.tag,
      repoName: "repo",
      installationId: id
    })
  },
  "projects.disconnectGithub": async (w) => {
    await gitHubRepo(w)
    return remove(`${w.project}/github/100`)
  },
  "tickets.createBranch": async (w) => {
    await gitHubRepo(w)
    return post(`${w.project}/tickets/${await w.ticket()}/branch`, {
      name: "feat/AL-1-new"
    })
  },
  "tickets.attachBranch": async (w) => {
    await gitHubRepo(w)
    return post(`${w.project}/tickets/${await w.ticket()}/attach-branch`, {
      name: "feat/AL-1-work"
    })
  },
  "tickets.clearBranch": async (w) => {
    await gitHubRepo(w)
    const ticket = `${w.project}/tickets/${await w.ticket()}`
    await w.post(`${ticket}/attach-branch`, { name: "feat/AL-1-work" })
    return remove(`${ticket}/branch`)
  },
  "tickets.openPr": async (w) => {
    await gitHubRepo(w)
    const ticket = `${w.project}/tickets/${await w.ticket()}`
    await w.post(`${ticket}/attach-branch`, { name: "feat/AL-1-work" })
    return post(`${ticket}/pr`, {})
  },
  "tickets.stackBranch": async (w) => {
    await gitHubRepo(w)
    const ticket = `${w.project}/tickets/${await w.ticket()}`
    await w.post(`${ticket}/attach-branch`, { name: "feat/AL-1-work" })
    return post(`${ticket}/stacked-branches`, { name: "feat/AL-1-more" })
  },
  "tickets.unstackBranch": async (w) => {
    await gitHubRepo(w)
    const ticket = `${w.project}/tickets/${await w.ticket()}`
    await w.post(`${ticket}/attach-branch`, { name: "feat/AL-1-work" })
    await w.post(`${ticket}/stacked-branches`, { name: "feat/AL-1-more" })
    return post(`${ticket}/stacked-branches/remove`, { name: "feat/AL-1-more" })
  },
  "projectImports.upload": importUpload,
  "projectImports.run": async (w) => {
    const id = await uploadImport(w)
    const run = post(`${w.org}/project-imports/${id}/run`, {
      name: "Imported",
      slug: "imported",
      key: "IM",
      people: []
    })
    return async () => {
      const reply = await w.app.send({ ...run, as: w.owner })
      for (let attempt = 0; attempt < 100; attempt++) {
        const { rows } = await w.sql(
          "select status from project_import where id=$1",
          [id]
        )
        if (rows[0].status === "succeeded") return reply
        await sleep(50)
      }
      throw new Error("Import never succeeded")
    }
  },
  "projectImports.cancel": async (w) =>
    post(`${w.org}/project-imports/${await uploadImport(w)}/cancel`),
  "everhour.connectProfile": async () =>
    put("/api/integrations/everhour/profile", { apiKey: "key" }),
  "everhour.disconnectProfile": async (w) => {
    await everhourProfile(w)
    return remove("/api/integrations/everhour/profile")
  },
  "everhour.connectProject": async (w) => {
    await everhourProfile(w)
    await w.ticket()
    await w.group()
    return post(`${w.project}/integrations/everhour/connect`)
  },
  "everhour.disconnectProject": everhour(async (w) =>
    remove(`${w.project}/integrations/everhour`)
  ),
  "everhour.syncProject": everhour(async (w) => {
    await w.ticket()
    await w.group()
    return post(`${w.project}/integrations/everhour/sync`)
  }),
  "everhour.startTicketTimer": startTimer,
  "everhour.startSprintTimer": async (w) => {
    const { group } = await sprintTicket(w)
    await everhourProject(w)
    return post(`${w.project}/groups/${group}/everhour/timer/start`, {
      workTypeKey: "development"
    })
  },
  "everhour.stopTimer": async (w) => {
    await w.ok(await startTimer(w))
    return post(`${w.org}/everhour/timer/stop`)
  },
  "everhour.logTime": async (w) => {
    const { ticket } = await sprintTicket(w)
    await everhourProject(w)
    return post(`${w.project}/everhour/time`, {
      workTypeKey: "development",
      seconds: 3600,
      date: "2026-12-29",
      ticketId: ticket
    })
  },
  "figma.disconnectProfile": async (w) => {
    const url = await get(w, "/api/integrations/figma/oauth/start")
    await get(
      w,
      `/api/integrations/figma/oauth/callback?code=code&state=${stateFrom(url)}`
    )
    return remove("/api/integrations/figma/profile")
  },
  "figma.connectProject": async (w) => {
    await w.storage()
    return post(`${w.project}/integrations/figma/connect`, {
      accessToken: "token"
    })
  },
  "figma.disconnectProject": async (w) => {
    await w.storage()
    await w.post(`${w.project}/integrations/figma/connect`, {
      accessToken: "token"
    })
    return remove(`${w.project}/integrations/figma`)
  },
  "t3code.connect": async () =>
    post("/api/integrations/t3code/connect", { mcpUrl: t3Url }),
  "t3code.disconnectProfile": async (w) => {
    await t3Connected(w)
    return remove("/api/integrations/t3code/profile")
  },
  "t3code.checkProfile": async (w) => {
    await t3Connected(w)
    return post("/api/integrations/t3code/profile/check")
  },
  "t3code.updateLaunchSettings": async (w) => {
    await t3Connected(w)
    return put("/api/integrations/t3code/settings", {
      promptTemplate: "Work on it",
      modelSelection: null,
      runtimeMode: null,
      workspace: "worktree"
    })
  },
  "t3code.setProject": async (w) => {
    await t3Connected(w)
    return put(`${w.project}/t3code/project`, { project: t3Project })
  },
  "agents.start": async (w) => {
    await t3Connected(w)
    return post(`${w.project}/tickets/${await w.ticket()}/agents/start`, {
      provider: "t3code",
      t3Project,
      clientRequestId: randomUUID()
    })
  },
  "jira.disconnectProfile": async (w) => {
    await get(w, await jiraProfile(w))
    return remove("/api/integrations/jira/profile")
  },
  "jiraMigrations.create": async (w) => {
    await w.storage()
    await get(w, await jiraProfile(w))
    return untilJira(
      w,
      post(`${w.org}/jira-migrations`, jiraSource()),
      "needs_configuration"
    )
  },
  "jiraMigrations.discard": async (w) => {
    const { path } = await jiraScan(w)
    const { revision } = await jiraAt(w, path, "needs_configuration")
    await w.post(`${path}/cancel`, { expectedRevision: revision })
    await jiraAt(w, path, "cancelled")
    return async () => {
      const reply = await w.app.send({ ...remove(path), as: w.owner })
      for (let attempt = 0; attempt < 100; attempt++) {
        const { rowCount } = await w.sql(
          "select 1 from jira_migration where organization_id=$1",
          [w.tag]
        )
        if (rowCount === 0) return reply
        await sleep(50)
      }
      throw new Error("Jira migration was never discarded")
    }
  },
  "jiraMigrations.rescan": async (w) => {
    const { path } = await jiraScan(w)
    const { revision } = await jiraAt(w, path, "needs_configuration")
    return untilJira(
      w,
      post(`${path}/rescan`, { expectedRevision: revision }),
      "needs_configuration"
    )
  },
  "jiraMigrations.configure": async (w) => (await jiraConfigure(w)).call,
  "jiraMigrations.run": async (w) => {
    const { path, call } = await jiraConfigure(w)
    await w.ok(call)
    const { revision } = await jiraAt(w, path, "ready")
    return untilJira(
      w,
      post(`${path}/run`, { expectedRevision: revision }),
      "succeeded"
    )
  },
  "jiraMigrations.cancel": async (w) => {
    const { path } = await jiraScan(w)
    const { revision } = await jiraAt(w, path, "needs_configuration")
    return untilJira(
      w,
      post(`${path}/cancel`, { expectedRevision: revision }),
      "cancelled"
    )
  },
  "slack.connectOrg": async (w) => {
    w.app.outbound.nextSlackTeam()
    return put(`${w.org}/integrations/slack`, slackCredentials)
  },
  "slack.disconnectOrg": async (w) => {
    await slackProject(w)
    return remove(`${w.org}/integrations/slack`)
  },
  "slack.saveProject": async (w) => {
    await slackOrg(w)
    return put(`${w.project}/integrations/slack`, slackSettings)
  },
  "slack.disconnectProject": async (w) => {
    await slackProject(w)
    return remove(`${w.project}/integrations/slack`)
  },
  "slack.testProject": async (w) => {
    await slackProject(w)
    return post(`${w.project}/integrations/slack/test`)
  },
  "slack.disconnectProfile": async (w) => {
    await slackOrg(w)
    const url = await get(
      w,
      `/api/integrations/slack/oauth/start?orgSlug=${w.tag}`
    )
    await get(
      w,
      `/api/integrations/slack/oauth/callback?code=${w.tag}&state=${stateFrom(url)}`
    )
    return remove(`${w.org}/integrations/slack/profile`)
  },
  "oauthApplications.revoke": async (w) => {
    await w.sql(
      "insert into oauth_client (id,client_id,name,redirect_uris,created_at) values ($1,$1,$1,array['http://localhost/callback'],now())",
      [w.tag]
    )
    await w.sql(
      "insert into oauth_provider_consent (id,client_id,user_id,scopes,created_at,updated_at) values ($1,$1,$2,array['openid'],now(),now())",
      [w.tag, w.owner]
    )
    return remove(`/api/oauth-applications/${w.tag}`)
  },
  "oauthApplications.consent": async (w) =>
    post("/api/oauth-applications/consent", {
      accept: true,
      oauth_query: await consentQuery(w)
    }),
  "oauthApplications.decideDeviceSignIn": async (w) =>
    post("/api/oauth-applications/device", {
      userCode: await userCode(w),
      approve: true
    }),
  "feedback.submit": async (w) =>
    post(`${w.org}/feedback`, {
      kind: "bug",
      title: "Report",
      description: "Broken",
      route: "/",
      attachmentIds: []
    }),
  "feedback.upload": async (w) => {
    await w.storage()
    return {
      ...post(`${w.org}/feedback/attachments`),
      body: form({ file: new File([png], "dot.png", { type: "image/png" }) })
    }
  },
  "feedbackIntake.receive": async (w) => {
    await w.ok(intakeReport(randomUUID()))
    return intakeReport(randomUUID())
  },
  "instance.changeEmail": async (w) => ({
    ...patch(`/api/instance/users/${w.dev}/email`, {
      email: `${w.tag}-changed@example.test`
    }),
    as: await admin(w)
  }),
  "instance.removeSignIn": async (w) => {
    for (const provider of ["github", "google"])
      await w.sql(
        "insert into account (id,account_id,provider_id,user_id,updated_at) values ($1,$1,$2,$3,now())",
        [`${w.dev}-${provider}`, provider, w.dev]
      )
    return {
      ...remove(`/api/instance/users/${w.dev}/sign-in-methods/github`),
      as: await admin(w)
    }
  },
  "instance.signOutUser": async (w) => {
    await w.app.cookieOf(w.dev)
    return {
      ...post(`/api/instance/users/${w.dev}/sign-out`),
      as: await admin(w)
    }
  },
  "instance.setUserDisabled": async (w) => ({
    ...put(`/api/instance/users/${w.dev}/disabled`, { disabled: true }),
    as: await admin(w)
  })
} satisfies Readonly<Record<string, Case>>
