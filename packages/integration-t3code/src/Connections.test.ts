import type { userT3codeIntegration } from "@pp/db/schema"
import * as DateTime from "effect/DateTime"
import { describe, expect, it } from "vitest"

import { failureDetail, toProfile } from "./Connections"

const at = (iso: string) => DateTime.toDate(DateTime.makeUnsafe(iso))

const row: typeof userT3codeIntegration.$inferSelect = {
  userId: "user-1",
  mcpUrl: "https://abc.relay.example/mcp",
  issuer: "https://abc.relay.example",
  revocationEndpoint: "https://abc.relay.example/oauth/mcp/revoke",
  clientId: "client",
  encryptedAccessToken: "sealed",
  accessTokenNonce: "n",
  accessTokenTag: "t",
  scopes: ["orchestration:read", "orchestration:operate"],
  expiresAt: at("2026-12-30T12:00:00Z"),
  environmentId: "env-1",
  environmentLabel: "Mac",
  status: "active",
  connectedAt: at("2026-11-30T12:00:00Z"),
  updatedAt: at("2026-11-30T12:00:00Z"),
  lastVerifiedAt: at("2026-11-30T12:00:00Z"),
  lastCheckStatus: "ok",
  lastCheckError: null
}

const before = at("2026-12-01T00:00:00Z")
const after = at("2026-12-31T00:00:00Z")

describe("toProfile", () => {
  it("is active before the sign-in expires", () => {
    expect(toProfile(row, before)).toMatchObject({
      connected: true,
      status: "active",
      reconnectReason: null,
      environmentLabel: "Mac",
      canStartThreads: true
    })
  })

  it("needs reconnecting once the sign-in has expired", () => {
    expect(toProfile(row, after)).toMatchObject({
      status: "reconnect_required",
      reconnectReason: "expired"
    })
  })

  it("reads a refused token before expiry as revoked", () => {
    expect(
      toProfile({ ...row, status: "reconnect_required" }, before)
    ).toMatchObject({
      status: "reconnect_required",
      reconnectReason: "revoked"
    })
  })

  it("can't start threads with a read-only approval", () => {
    expect(
      toProfile({ ...row, scopes: ["orchestration:read"] }, before)
        .canStartThreads
    ).toBe(false)
  })
})

describe("failureDetail", () => {
  it("keeps the sentence T3 Code wrote when it refused a call", () => {
    expect(
      failureDetail(
        JSON.stringify({
          _tag: "OrchestratorMcpFailure",
          code: "invalid_request",
          message: 'Base ref "origin/main" does not resolve to a commit.'
        })
      )
    ).toBe('Base ref "origin/main" does not resolve to a commit.')
  })

  it("passes plain text through", () => {
    expect(failureDetail("Something broke")).toBe("Something broke")
  })
})
