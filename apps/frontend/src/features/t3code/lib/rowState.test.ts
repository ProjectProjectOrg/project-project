import type { PersonalT3Code } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import { describe, expect, it } from "vitest"

import { t3codeRowState } from "./rowState"

const connected: PersonalT3Code = {
  connected: true,
  status: "active",
  reconnectReason: null,
  mcpUrl: "https://abc.relay.example/mcp",
  environmentId: "env-1",
  environmentLabel: "Luuk's MacBook Air",
  canStartThreads: true,
  connectedAt: DateTime.makeUnsafe("2026-11-30T12:00:00Z"),
  expiresAt: DateTime.makeUnsafe("2026-12-30T12:00:00Z"),
  lastVerifiedAt: DateTime.makeUnsafe("2026-11-30T12:00:00Z"),
  lastCheckError: null
}

describe("t3codeRowState", () => {
  it("is disconnected without a connection", () => {
    expect(
      t3codeRowState({ ...connected, connected: false, status: null })
    ).toEqual({ kind: "disconnected" })
  })

  it("names the environment, its expiry and its address when connected", () => {
    expect(t3codeRowState(connected)).toEqual({
      kind: "connected",
      environment: "Luuk's MacBook Air",
      expiresAt: DateTime.toDate(connected.expiresAt ?? DateTime.makeUnsafe(0)),
      readOnly: false,
      unreachable: false,
      mcpUrl: "https://abc.relay.example/mcp"
    })
  })

  it("falls back to the URL's host when T3 Code sent no label", () => {
    const state = t3codeRowState({ ...connected, environmentLabel: null })
    expect(state.kind === "connected" && state.environment).toBe(
      "abc.relay.example"
    )
  })

  it("flags a read-only approval and an unreachable machine", () => {
    const state = t3codeRowState({
      ...connected,
      canStartThreads: false,
      lastCheckError: "unreachable"
    })
    expect(state).toMatchObject({ readOnly: true, unreachable: true })
  })

  it("asks to reconnect with the reason and the URL to reuse", () => {
    expect(
      t3codeRowState({
        ...connected,
        status: "reconnect_required",
        reconnectReason: "expired"
      })
    ).toEqual({
      kind: "reconnect",
      reason: "expired",
      environment: "Luuk's MacBook Air",
      expiresAt: DateTime.toDate(connected.expiresAt ?? DateTime.makeUnsafe(0)),
      mcpUrl: "https://abc.relay.example/mcp"
    })
  })
})
