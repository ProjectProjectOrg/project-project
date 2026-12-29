// @effect-diagnostics-next-line nodeBuiltinImport:off
import { createHash, randomUUID } from "node:crypto"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { mkdtemp, readFile, rm } from "node:fs/promises"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { createServer, type Server } from "node:http"
import { tmpdir } from "node:os"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { join } from "node:path"

import { requireMcpAuth } from "@better-auth/mcp"
import { migrationsFolder } from "@pp/db"
import * as schema from "@pp/db/schema"
import { cliOAuthClient } from "@pp/shared"
import { betterAuth } from "better-auth"
import { makeSignature } from "better-auth/crypto"
import { toNodeHandler } from "better-auth/node"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { DateTime, Layer, Option, Redacted, Schema } from "effect"
import { HttpRouter } from "effect/http"
import * as Predicate from "effect/Predicate"
import { Pool } from "pg"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import {
  BuiltInOAuthClientConflict,
  builtInOAuthClient
} from "./builtInOAuthClient"
import { type Auth, makeAuth } from "./config"

const decodeUnknownAuthorizationServerMetadataSync = Schema.decodeUnknownSync(
  Schema.Struct({
    authorization_endpoint: Schema.String,
    token_endpoint: Schema.String,
    registration_endpoint: Schema.String
  })
)

const decodeUnknownProtectedResourceMetadataSync = Schema.decodeUnknownSync(
  Schema.Struct({
    resource: Schema.String,
    authorization_servers: Schema.Array(Schema.String)
  })
)

const decodeUnknownClientMetadataSupportSync = Schema.decodeUnknownSync(
  Schema.Struct({ client_id_metadata_document_supported: Schema.Boolean })
)

// oxlint-disable-next-line typescript/no-floating-promises, anti-slop/no-module-mocking -- bun hoists vi.mock above the imports, where it cannot be awaited; cimdTransport exists as the place to replace the network fetch, and makeAuth takes no transport
vi.mock("./cimdTransport", () => ({
  fetchClientMetadataResource:
    vi.fn<typeof import("./cimdTransport").fetchClientMetadataResource>()
}))

const httpFetch = globalThis.fetch.bind(globalThis)

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL
const Client = Schema.Struct({ client_id: Schema.String })

const decodeUnknownClientSync = Schema.decodeUnknownSync(Client)
const Redirect = Schema.Struct({ url: Schema.String })

const decodeUnknownRedirectSync = Schema.decodeUnknownSync(Redirect)
const Token = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String
})

const decodeUnknownTokenSync = Schema.decodeUnknownSync(Token)

const decodeUnknownDeviceCodeSync = Schema.decodeUnknownSync(
  Schema.Struct({
    device_code: Schema.String,
    user_code: Schema.String,
    verification_uri: Schema.String
  })
)

const metadataDocumentFor = (id: string) =>
  new Response(
    JSON.stringify({
      client_id: id,
      client_name: "CIMD test agent",
      redirect_uris: ["http://127.0.0.1:15999/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none"
    }),
    {
      status: 200,
      headers: {
        "content-type": "application/json",
        "cache-control": "public, max-age=0"
      }
    }
  )

describe.skipIf(!databaseUrl)("MCP OAuth provider compatibility", () => {
  let server: Server
  let pool: Pool
  let baseUrl: string
  let auth: Auth
  let cookie: string
  let clientId: string | undefined
  let projectsDir: string
  let handleApi: (request: Request) => Promise<Response>
  let disposeApi: (() => Promise<void>) | undefined
  const migratedClientId = randomUUID()
  const unrelatedClientId = randomUUID()
  const cimdClientId = "https://agent.example/oauth/client.json"
  const deviceClientId = randomUUID()
  const userId = randomUUID()
  const secret = "isolated-effect-v4-oauth-compatibility-test-secret"

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("Test database URL is required")
    const url = new URL(databaseUrl)
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !url.pathname.startsWith("/projectproject_effect_v4_")
    ) {
      throw new Error("OAuth tests require an isolated local test database")
    }
    pool = new Pool({ connectionString: databaseUrl })
    await migrate(drizzle({ client: pool }), {
      migrationsFolder
    })
    server = createServer()
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    if (!address || Predicate.isString(address))
      throw new Error("Missing test server address")
    baseUrl = `http://127.0.0.1:${address.port}`
    vi.stubEnv("DATABASE_URL", databaseUrl)
    vi.stubEnv("BETTER_AUTH_URL", baseUrl)
    vi.stubEnv("MCP_RESOURCE_URL", baseUrl)
    vi.stubEnv("BETTER_AUTH_SECRET", secret)
    projectsDir = await mkdtemp(
      join(tmpdir(), "projectproject-effect-v4-oauth-")
    )
    vi.stubEnv("PROJECTS_DIR", projectsDir)
    vi.stubEnv("GITHUB_APP_ID", "123")
    vi.stubEnv("GITHUB_APP_PRIVATE_KEY", "-----BEGIN PRIVATE KEY-----test")
    vi.stubEnv("GITHUB_APP_CLIENT_ID", "test")
    vi.stubEnv("GITHUB_APP_CLIENT_SECRET", "test")
    await pool.query(
      "INSERT INTO oauth_application (id, client_id, redirect_urls) VALUES ($1, $1, $2)",
      [migratedClientId, "http://127.0.0.1:15998/callback"]
    )
    await pool.query(
      `INSERT INTO oauth_client (id, client_id, redirect_uris, token_endpoint_auth_method, grant_types, response_types, require_pkce)
       VALUES ($1, $1, $2, 'none', $3, $4, true)`,
      [
        migratedClientId,
        ["http://127.0.0.1:15998/callback"],
        ["authorization_code", "refresh_token"],
        ["code"]
      ]
    )
    auth = makeAuth(
      {
        databaseUrl: Redacted.make(databaseUrl),
        secret: Redacted.make(secret),
        baseUrl: Option.some(baseUrl),
        resourceOrigin: baseUrl,
        github: Option.none(),
        google: Option.none(),
        microsoft: Option.none(),
        microsoftTenantId: "common",
        appVersion: "dev"
      },
      drizzle({ client: pool, relations: schema.relations })
    )
    const { McpLive } = await import("../mcp/Mcp")
    const { ToolsRouteLive } = await import("../tools/http")
    const { BackendServicesLive, BackendInfrastructureLive } =
      await import("../runtime")
    const app = Layer.mergeAll(McpLive, ToolsRouteLive).pipe(
      Layer.provide(
        BackendServicesLive.pipe(Layer.provideMerge(BackendInfrastructureLive))
      )
    )
    const built = HttpRouter.toWebHandler(app, { disableLogger: true })
    handleApi = built.handler
    disposeApi = built.dispose
    server.on("request", toNodeHandler(auth))
    await pool.query(
      'INSERT INTO "user" (id,name,email,email_verified,created_at,updated_at) VALUES ($1,$2,$3,true,now(),now())',
      [userId, "OAuth Test", `${userId}@example.test`]
    )
    const context = await auth.$context
    const session = await context.internalAdapter.createSession(userId)
    if (!session) throw new Error("Failed to create test session")
    cookie = `better-auth.session_token=${encodeURIComponent(`${session.token}.${await makeSignature(session.token, secret)}`)}`
  })

  afterAll(async () => {
    const results = await Promise.allSettled([
      disposeApi?.(),
      projectsDir
        ? rm(projectsDir, { recursive: true, force: true })
        : Promise.resolve(),
      (async () => {
        if (!pool) return
        try {
          const deletions = await Promise.allSettled([
            pool.query(
              "DELETE FROM oauth_client WHERE client_id IN ($1, $2, $3, $4, $5)",
              [
                clientId,
                unrelatedClientId,
                migratedClientId,
                cimdClientId,
                deviceClientId
              ]
            ),
            pool.query("DELETE FROM oauth_application WHERE client_id=$1", [
              migratedClientId
            ]),
            pool.query('DELETE FROM "user" WHERE id=$1', [userId])
          ])
          for (const result of deletions)
            if (result.status === "rejected") throw result.reason
        } finally {
          await pool.end()
        }
      })(),
      server
        ? new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve()))
          )
        : Promise.resolve()
    ])
    vi.unstubAllEnvs()
    const errors = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : []
    )
    if (errors.length)
      throw new AggregateError(errors, "OAuth test cleanup failed")
  }, 30_000)

  it("links migrated clients once across repeated auth initialization", async () => {
    const before = await pool.query(
      "SELECT id, resource_id FROM oauth_client_resource WHERE client_id=$1",
      [migratedClientId]
    )
    expect(before.rows).toEqual([
      { id: expect.any(String), resource_id: `${baseUrl}/mcp` }
    ])
    await betterAuth({
      ...auth.options,
      plugins: auth.options.plugins.filter((plugin) => plugin.id !== "cimd")
    }).$context
    const after = await pool.query(
      "SELECT id, resource_id FROM oauth_client_resource WHERE client_id=$1",
      [migratedClientId]
    )
    expect(after.rows).toEqual(before.rows)
  })

  it("migrates malformed legacy metadata without copying clients missing redirects", async () => {
    const migration = await readFile(
      `${migrationsFolder}/20260907091000_better_auth_17/migration.sql`,
      "utf8"
    )
    const backfill = migration
      .split("--> statement-breakpoint")
      .find((statement) => statement.includes('INSERT INTO "oauth_client"'))
    if (!backfill) throw new Error("Missing client backfill")
    const connection = await pool.connect()
    try {
      await connection.query("BEGIN")
      await connection.query(
        "CREATE TEMP TABLE oauth_application (LIKE public.oauth_application INCLUDING ALL) ON COMMIT DROP"
      )
      await connection.query(
        "CREATE TEMP TABLE oauth_client (LIKE public.oauth_client INCLUDING ALL) ON COMMIT DROP"
      )
      await connection.query(`INSERT INTO oauth_application (id, client_id, redirect_urls, metadata) VALUES
        ('valid', 'valid', 'http://localhost/callback', '{"ok":true}'),
        ('malformed', 'malformed', 'http://localhost/callback', '{broken'),
        ('null', 'null', NULL, NULL),
        ('empty', 'empty', '', ''),
        ('whitespace', 'whitespace', '  ', '')`)
      await connection.query(backfill)
      const result = await connection.query(
        "SELECT id, metadata, redirect_uris FROM oauth_client ORDER BY id"
      )
      expect(result.rows).toEqual([
        {
          id: "malformed",
          metadata: { legacy: "{broken" },
          redirect_uris: ["http://localhost/callback"]
        },
        {
          id: "valid",
          metadata: { ok: true },
          redirect_uris: ["http://localhost/callback"]
        }
      ])
    } finally {
      await connection.query("ROLLBACK")
      connection.release()
    }
  })

  it("discovers, registers, and reauthorizes migrated clients with resource-bound PKCE tokens", async () => {
    const discovery = await httpFetch(
      `${baseUrl}/.well-known/oauth-authorization-server/api/auth`
    )
    expect(discovery.status).toBe(200)
    const metadata = decodeUnknownAuthorizationServerMetadataSync(
      await discovery.json()
    )
    expect(metadata.authorization_endpoint).toBe(
      `${baseUrl}/api/auth/oauth2/authorize`
    )
    const resource = `${baseUrl}/mcp`
    const resourceMetadata = await httpFetch(
      `${baseUrl}/.well-known/oauth-protected-resource/mcp`
    )
    expect(resourceMetadata.status).toBe(200)
    const protectedMetadata = decodeUnknownProtectedResourceMetadataSync(
      await resourceMetadata.json()
    )
    expect(protectedMetadata.resource).toBe(resource)
    expect(protectedMetadata.authorization_servers).toContain(
      `${baseUrl}/api/auth`
    )
    const registration = await httpFetch(metadata.registration_endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Migration test",
        application_type: "native",
        redirect_uris: ["http://127.0.0.1:15998/callback"],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"]
      })
    })
    expect(registration.status, await registration.clone().text()).toBe(201)
    clientId = decodeUnknownClientSync(await registration.json()).client_id
    await pool.query(
      "INSERT INTO oauth_client (id, client_id, redirect_uris, user_id) VALUES ($1, $1, $2, $3)",
      [unrelatedClientId, ["http://localhost/unrelated"], userId]
    )
    await pool.query(
      "INSERT INTO oauth_provider_consent (id, client_id, user_id, scopes, created_at, updated_at) VALUES ($1, $1, $2, $3, now(), now())",
      [unrelatedClientId, userId, ["openid"]]
    )
    const registrationMapping = await pool.query(
      "SELECT resource_id FROM oauth_client_resource WHERE client_id=$1",
      [clientId]
    )
    expect(registrationMapping.rows).toEqual([{ resource_id: resource }])
    await pool.query("DELETE FROM oauth_client WHERE client_id=$1", [clientId])
    clientId = migratedClientId
    const verifier =
      "effect-v4-migration-pkce-verifier-0123456789-abcdefghijklmnopqrstuvwxyz"
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: "http://127.0.0.1:15998/callback",
      response_type: "code",
      scope: "openid profile offline_access",
      resource,
      state: "roundtrip-state",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url")
    })
    const authorization = await auth.handler(
      new Request(`${metadata.authorization_endpoint}?${query.toString()}`, {
        headers: {
          cookie,
          accept: "text/html",
          "sec-fetch-mode": "navigate",
          "sec-fetch-dest": "document"
        }
      })
    )
    expect(authorization.status).toBe(302)
    const consentUrl = new URL(authorization.headers.get("location")!, baseUrl)
    expect(consentUrl.pathname).toBe("/oauth/consent")
    expect(consentUrl.searchParams.has("sig")).toBe(true)
    const tampered = await httpFetch(`${baseUrl}/api/auth/oauth2/consent`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin: baseUrl },
      body: JSON.stringify({
        accept: true,
        oauth_query: `${consentUrl.search.slice(1)}&scope=admin`
      })
    })
    expect(tampered.status, await tampered.clone().text()).toBe(400)
    const consent = await httpFetch(`${baseUrl}/api/auth/oauth2/consent`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin: baseUrl },
      body: JSON.stringify({
        accept: true,
        oauth_query: consentUrl.search.slice(1)
      })
    })
    expect(consent.status).toBe(200)
    const callback = new URL(
      decodeUnknownRedirectSync(await consent.json()).url
    )
    expect(callback.searchParams.get("state")).toBe("roundtrip-state")
    const code = callback.searchParams.get("code")
    expect(code).toBeTruthy()
    const tokenBody = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      code: code!,
      redirect_uri: "http://127.0.0.1:15998/callback",
      code_verifier: verifier,
      resource
    })
    const tokenResponse = await httpFetch(metadata.token_endpoint, {
      method: "POST",
      body: tokenBody
    })
    expect(tokenResponse.status, await tokenResponse.clone().text()).toBe(200)
    const token = decodeUnknownTokenSync(await tokenResponse.json())
    const protectedHandler = requireMcpAuth(
      auth,
      async (_request, claims) => {
        expect(claims.pp_consent_ids).not.toContain(unrelatedClientId)
        expect(claims.pp_consent_ids).toHaveLength(1)
        return Response.json({ userId: claims.sub })
      },
      { resource }
    )
    const protectedResponse = await protectedHandler(
      new Request(resource, {
        headers: { authorization: `Bearer ${token.access_token}` }
      })
    )
    expect(protectedResponse.status).toBe(200)
    expect(await protectedResponse.json()).toEqual({ userId })
    const wrongResource = requireMcpAuth(
      auth,
      async () => new Response("wrong resource"),
      { resource: `${baseUrl}/another-resource` }
    )
    expect(
      (
        await wrongResource(
          new Request(resource, {
            headers: { authorization: `Bearer ${token.access_token}` }
          })
        )
      ).status
    ).toBe(401)
    const listTools = () =>
      handleApi(
        new Request(resource, {
          method: "POST",
          headers: {
            authorization: `Bearer ${token.access_token}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": "2026-07-28",
            "mcp-method": "tools/list"
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/list",
            params: {
              _meta: {
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientInfo": {
                  name: "test",
                  version: "1"
                },
                "io.modelcontextprotocol/clientCapabilities": {}
              }
            }
          })
        })
      )
    expect((await listTools()).status).toBe(200)
    await pool.query(
      "UPDATE oauth_provider_consent SET id=$1 WHERE user_id=$2 AND client_id=$3",
      [randomUUID(), userId, clientId]
    )
    const revoked = await listTools()
    expect(revoked.status).toBe(401)
    expect(revoked.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource/mcp"`
    )
    const refreshBody = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: token.refresh_token,
      resource
    })
    const refreshed = await httpFetch(metadata.token_endpoint, {
      method: "POST",
      body: refreshBody
    })
    expect(refreshed.status, await refreshed.clone().text()).toBe(200)
    const rotated = decodeUnknownTokenSync(await refreshed.json())
    expect(rotated.refresh_token).not.toBe(token.refresh_token)
    // Within `refreshTokenReuseInterval` a retried refresh replays the rotated
    // response instead of tripping breach detection, which would delete every
    // refresh token for this client/user pair.
    const refreshReplay = await httpFetch(metadata.token_endpoint, {
      method: "POST",
      body: refreshBody
    })
    expect(refreshReplay.status, await refreshReplay.clone().text()).toBe(200)
    const replayed = decodeUnknownTokenSync(await refreshReplay.json())
    expect(replayed.refresh_token).toBe(rotated.refresh_token)
    const replay = await httpFetch(metadata.token_endpoint, {
      method: "POST",
      body: tokenBody
    })
    expect(replay.status).toBe(400)
  })

  it("signs the PP CLI in with PKCE on any loopback port, for the tools resource only", async () => {
    const toolsResource = `${baseUrl}${cliOAuthClient.resourcePath}`
    const mcpResource = `${baseUrl}/mcp`
    const redirectUri = "http://127.0.0.1:54321/callback"
    const verifier = `pp-cli-pkce-verifier-${randomUUID()}-${randomUUID()}`
    for (const table of ["oauth_provider_consent", "oauth_refresh_token"])
      await pool.query(
        `DELETE FROM ${table} WHERE client_id=$1 AND user_id=$2`,
        [cliOAuthClient.id, userId]
      )
    const authorize = (params: Readonly<Record<string, string>>) =>
      auth.handler(
        new Request(
          `${baseUrl}/api/auth/oauth2/authorize?${new URLSearchParams({
            client_id: cliOAuthClient.id,
            redirect_uri: redirectUri,
            response_type: "code",
            scope: "openid profile email offline_access",
            resource: toolsResource,
            state: "cli-state",
            code_challenge_method: "S256",
            code_challenge: createHash("sha256")
              .update(verifier)
              .digest("base64url"),
            ...params
          }).toString()}`,
          {
            headers: {
              cookie,
              accept: "text/html",
              "sec-fetch-mode": "navigate",
              "sec-fetch-dest": "document"
            }
          }
        )
      )
    const reachesConsent = async (response: Response) =>
      response.status === 302 &&
      new URL(response.headers.get("location") ?? "/", baseUrl).pathname ===
        "/oauth/consent"
    expect(
      await reachesConsent(
        await authorize({ code_challenge: "", code_challenge_method: "" })
      )
    ).toBe(false)
    expect(
      await reachesConsent(
        await authorize({ redirect_uri: "http://localhost:54321/callback" })
      )
    ).toBe(false)
    expect(
      await reachesConsent(
        await authorize({ redirect_uri: "http://127.0.0.1:54321/other" })
      )
    ).toBe(false)
    expect(
      await reachesConsent(await authorize({ resource: mcpResource }))
    ).toBe(false)
    const callbackFor = async () => {
      const authorization = await authorize({})
      const location = new URL(
        authorization.headers.get("location") ?? "/",
        baseUrl
      )
      if (location.pathname !== "/oauth/consent") return location
      const consent = await httpFetch(`${baseUrl}/api/auth/oauth2/consent`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie,
          origin: baseUrl
        },
        body: JSON.stringify({
          accept: true,
          oauth_query: location.search.slice(1)
        })
      })
      expect(consent.status, await consent.clone().text()).toBe(200)
      return new URL(decodeUnknownRedirectSync(await consent.json()).url)
    }
    expect(await reachesConsent(await authorize({}))).toBe(true)
    const exchange = async (codeVerifier: string) => {
      const callback = await callbackFor()
      expect(callback.origin + callback.pathname).toBe(redirectUri)
      return httpFetch(`${baseUrl}/api/auth/oauth2/token`, {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: cliOAuthClient.id,
          code: callback.searchParams.get("code") ?? "",
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
          resource: toolsResource
        })
      })
    }
    const wrongVerifier = await exchange(`wrong-${verifier}`)
    expect(wrongVerifier.ok).toBe(false)
    expect(await wrongVerifier.text()).not.toContain("access_token")
    const tokenResponse = await exchange(verifier)
    expect(tokenResponse.status, await tokenResponse.clone().text()).toBe(200)
    const token = decodeUnknownTokenSync(await tokenResponse.json())
    const verifiedFor = (resource: string) =>
      requireMcpAuth(auth, async () => new Response("ok"), { resource })(
        new Request(resource, {
          headers: { authorization: `Bearer ${token.access_token}` }
        })
      )
    expect((await verifiedFor(toolsResource)).status).toBe(200)
    expect((await verifiedFor(mcpResource)).status).toBe(401)
    const refresh = await pool.query(
      "SELECT expires_at, created_at FROM oauth_refresh_token WHERE client_id=$1 AND user_id=$2",
      [cliOAuthClient.id, userId]
    )
    const lifetimeDays = refresh.rows.map((row) =>
      Math.round(
        (row.expires_at.getTime() - row.created_at.getTime()) / 86_400_000
      )
    )
    expect(lifetimeDays).toEqual([90])
  })

  it("signs the PP CLI in with a device code, redeemable only once its consent is recorded, for the CLI only", async () => {
    const toolsResource = `${baseUrl}${cliOAuthClient.resourcePath}`
    const requestCode = (client: string) =>
      httpFetch(`${baseUrl}/api/auth/device/code`, {
        method: "POST",
        body: new URLSearchParams({
          client_id: client,
          scope: "openid profile email offline_access",
          resource: toolsResource
        })
      })
    await pool.query(
      `INSERT INTO oauth_client (id, client_id, redirect_uris, token_endpoint_auth_method, grant_types, response_types, require_pkce)
       VALUES ($1, $1, $2, 'none', $3, $4, true)`,
      [deviceClientId, [], ["urn:ietf:params:oauth:grant-type:device_code"], []]
    )
    expect((await requestCode(deviceClientId)).status).toBe(400)
    const newCode = async () => {
      const response = await requestCode(cliOAuthClient.id)
      expect(response.status, await response.clone().text()).toBe(200)
      return decodeUnknownDeviceCodeSync(await response.json())
    }
    const code = await newCode()
    expect(code.verification_uri).toBe(`${baseUrl}${cliOAuthClient.devicePath}`)
    await pool.query(
      "DELETE FROM oauth_provider_consent WHERE client_id=$1 AND user_id=$2",
      [cliOAuthClient.id, userId]
    )
    const poll = (deviceCode: string) =>
      httpFetch(`${baseUrl}/api/auth/oauth2/token`, {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          client_id: cliOAuthClient.id,
          device_code: deviceCode,
          resource: toolsResource
        })
      })
    const pollAnswer = async (deviceCode: string) =>
      (await poll(deviceCode)).json()
    expect(await pollAnswer(code.device_code)).toMatchObject({
      error: "authorization_pending"
    })
    const stalled = await newCode()
    const approveWithoutConsent = (expiresIn: string) =>
      pool.query(
        "UPDATE device_code SET status='approved', user_id=$2, last_polled_at=NULL, expires_at=now() + $3::interval WHERE device_code=$1",
        [stalled.device_code, userId, expiresIn]
      )
    await approveWithoutConsent("10 minutes")
    expect(await pollAnswer(stalled.device_code)).toMatchObject({
      error: "authorization_pending"
    })
    await approveWithoutConsent("-1 second")
    expect(await pollAnswer(stalled.device_code)).toMatchObject({
      error: "expired_token"
    })
    const signedIn = { cookie, origin: baseUrl }
    await auth.api.deviceVerify({
      query: { user_code: code.user_code },
      headers: new Headers(signedIn)
    })
    await auth.api.deviceApprove({
      body: { userCode: code.user_code },
      headers: new Headers(signedIn)
    })
    await pool.query(
      "UPDATE device_code SET last_polled_at = NULL WHERE device_code=$1",
      [code.device_code]
    )
    const tokenResponse = await poll(code.device_code)
    expect(tokenResponse.status, await tokenResponse.clone().text()).toBe(200)
    const token = decodeUnknownTokenSync(await tokenResponse.json())
    const me = await handleApi(
      new Request(`${toolsResource}/me`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token.access_token}`,
          "content-type": "application/json"
        },
        body: "{}"
      })
    )
    expect(me.status, await me.clone().text()).toBe(200)
  })

  it("won't take over an oauth_client it didn't create, and keeps the CLI to the tools resource", async () => {
    const toolsResource = `${baseUrl}${cliOAuthClient.resourcePath}`
    const client = { ...cliOAuthClient, id: randomUUID() }
    const register = () =>
      builtInOAuthClient({
        db: drizzle({ client: pool }),
        client,
        resource: { identifier: toolsResource, name: client.name }
      }).init()
    try {
      await register()
      await pool.query(
        "INSERT INTO oauth_client_resource (id, client_id, resource_id, created_at) VALUES ($1, $2, $3, now())",
        [randomUUID(), client.id, `${baseUrl}/mcp`]
      )
      await register()
      const links = await pool.query(
        "SELECT resource_id FROM oauth_client_resource WHERE client_id=$1",
        [client.id]
      )
      expect(links.rows).toEqual([{ resource_id: toolsResource }])
      await pool.query(
        "UPDATE oauth_client SET client_secret='not-ours' WHERE client_id=$1",
        [client.id]
      )
      await expect(register()).rejects.toBeInstanceOf(
        BuiltInOAuthClientConflict
      )
      const kept = await pool.query(
        "SELECT client_secret FROM oauth_client WHERE client_id=$1",
        [client.id]
      )
      expect(kept.rows).toEqual([{ client_secret: "not-ours" }])
    } finally {
      await pool.query("DELETE FROM oauth_client WHERE client_id=$1", [
        client.id
      ])
    }
  })

  const signInWithMetadataDocument = async (id: string) => {
    const resource = `${baseUrl}/mcp`
    const verifier = `${randomUUID()}${randomUUID()}`
    const query = new URLSearchParams({
      client_id: id,
      redirect_uri: "http://127.0.0.1:15999/callback",
      response_type: "code",
      scope: "openid profile email offline_access",
      resource,
      state: "state",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url")
    })
    const authorization = await auth.handler(
      new Request(`${baseUrl}/api/auth/oauth2/authorize?${query.toString()}`, {
        headers: {
          cookie,
          accept: "text/html",
          "sec-fetch-mode": "navigate",
          "sec-fetch-dest": "document"
        }
      })
    )
    const consentUrl = new URL(authorization.headers.get("location")!, baseUrl)
    const consent = await httpFetch(`${baseUrl}/api/auth/oauth2/consent`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin: baseUrl },
      body: JSON.stringify({
        accept: true,
        oauth_query: consentUrl.search.slice(1)
      })
    })
    const callback = new URL(
      decodeUnknownRedirectSync(await consent.json()).url
    )
    const tokenResponse = await httpFetch(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: id,
        code: callback.searchParams.get("code")!,
        redirect_uri: "http://127.0.0.1:15999/callback",
        code_verifier: verifier,
        resource
      })
    })
    expect(tokenResponse.status, await tokenResponse.clone().text()).toBe(200)
    return decodeUnknownTokenSync(await tokenResponse.json())
  }

  const refresh = (id: string, refreshToken: string) =>
    httpFetch(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: id,
        refresh_token: refreshToken,
        resource: `${baseUrl}/mcp`
      })
    })

  it("keeps a known client signed in when its metadata document can't be fetched", async () => {
    const id = "https://unreachable.example/oauth/client.json"
    const { fetchClientMetadataResource } = await import("./cimdTransport")
    vi.mocked(fetchClientMetadataResource).mockImplementation(async () =>
      metadataDocumentFor(id)
    )
    const token = await signInWithMetadataDocument(id)
    vi.mocked(fetchClientMetadataResource).mockImplementation(async () => {
      throw new TypeError("fetch failed")
    })
    const refreshed = await refresh(id, token.refresh_token)
    expect(refreshed.status, await refreshed.clone().text()).toBe(200)
  })

  it("gives refreshes that arrive together the same new tokens", async () => {
    const id = "https://concurrent.example/oauth/client.json"
    const { fetchClientMetadataResource } = await import("./cimdTransport")
    vi.mocked(fetchClientMetadataResource).mockImplementation(async () =>
      metadataDocumentFor(id)
    )
    const token = await signInWithMetadataDocument(id)
    const responses = await Promise.all(
      Array.from({ length: 4 }, () => refresh(id, token.refresh_token))
    )
    const rotated = await Promise.all(
      responses.map(async (response) =>
        response.status === 200
          ? decodeUnknownTokenSync(await response.json()).refresh_token
          : await response.text()
      )
    )
    expect(new Set(rotated).size, rotated.join("\n")).toBe(1)
    expect(rotated[0]).not.toBe(token.refresh_token)
  })

  it("catches up a client whose refresh token was replaced days ago", async () => {
    const id = "https://stale.example/oauth/client.json"
    const { fetchClientMetadataResource } = await import("./cimdTransport")
    vi.mocked(fetchClientMetadataResource).mockImplementation(async () =>
      metadataDocumentFor(id)
    )
    const first = await signInWithMetadataDocument(id)
    const replaced = [first.refresh_token]
    for (let rotation = 0; rotation < 3; rotation += 1) {
      const response = await refresh(id, replaced[replaced.length - 1])
      replaced.push(decodeUnknownTokenSync(await response.json()).refresh_token)
    }
    vi.setSystemTime(
      DateTime.toDate(DateTime.add(DateTime.nowUnsafe(), { days: 2 }))
    )
    try {
      const late = await refresh(id, first.refresh_token)
      expect(late.status, await late.clone().text()).toBe(200)
      expect(replaced).not.toContain(
        decodeUnknownTokenSync(await late.json()).refresh_token
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("advertises Client ID Metadata Document support", async () => {
    const response = await httpFetch(
      `${baseUrl}/.well-known/oauth-authorization-server/api/auth`
    )
    expect(response.status).toBe(200)
    const metadata = decodeUnknownClientMetadataSupportSync(
      await response.json()
    )
    expect(metadata.client_id_metadata_document_supported).toBe(true)
  })

  it("accepts an HTTPS metadata URL as client_id", async () => {
    const { fetchClientMetadataResource } = await import("./cimdTransport")
    vi.mocked(fetchClientMetadataResource).mockImplementation(async () =>
      metadataDocumentFor(cimdClientId)
    )
    const verifier = randomUUID()
    const challenge = createHash("sha256").update(verifier).digest("base64url")
    const authorize = new URL(`${baseUrl}/api/auth/oauth2/authorize`)
    authorize.searchParams.set("client_id", cimdClientId)
    authorize.searchParams.set(
      "redirect_uri",
      "http://127.0.0.1:15999/callback"
    )
    authorize.searchParams.set("response_type", "code")
    authorize.searchParams.set("scope", "openid")
    authorize.searchParams.set("code_challenge", challenge)
    authorize.searchParams.set("code_challenge_method", "S256")
    authorize.searchParams.set("resource", `${baseUrl}/mcp`)
    const response = await httpFetch(authorize, {
      headers: {
        cookie,
        accept: "text/html",
        "sec-fetch-mode": "navigate",
        "sec-fetch-dest": "document"
      },
      redirect: "manual"
    })
    expect([200, 302]).toContain(response.status)
    const location = response.headers.get("location") ?? ""
    expect(location).not.toContain("error=")
    const stored = await pool.query(
      "SELECT name FROM oauth_client WHERE client_id=$1",
      [cimdClientId]
    )
    expect(stored.rows[0]?.name).toBe("CIMD test agent")
  })
})
