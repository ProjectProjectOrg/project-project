import * as Result from "effect/reactivity/AsyncResult"
import { describe, expect, it } from "vitest"

import {
  accountStatus,
  slackStatus,
  statusOf,
  t3codeStatus
} from "./connectionStatus"

describe("accountStatus", () => {
  it("is idle until connected", () => {
    expect(accountStatus({ connected: false }).tone).toBe("idle")
  })

  it("is connected, or needs a look when its last check failed", () => {
    expect(accountStatus({ connected: true, lastCheckError: null }).tone).toBe(
      "connected"
    )
    expect(
      accountStatus({ connected: true, lastCheckError: "unauthorized" }).tone
    ).toBe("attention")
  })
})

describe("slackStatus", () => {
  it("has nothing to link without a workspace", () => {
    expect(slackStatus([]).label).toBe("No workspace yet")
  })

  it("is connected once any workspace is linked", () => {
    expect(slackStatus([{ slackUserId: null }]).tone).toBe("idle")
    expect(
      slackStatus([{ slackUserId: null }, { slackUserId: "U1" }]).tone
    ).toBe("connected")
  })
})

describe("t3codeStatus", () => {
  it("asks to reconnect an expired or revoked sign-in", () => {
    expect(
      t3codeStatus({ connected: true, status: "reconnect_required" }).tone
    ).toBe("attention")
    expect(t3codeStatus({ connected: true, status: "active" }).tone).toBe(
      "connected"
    )
    expect(t3codeStatus({ connected: false, status: null }).tone).toBe("idle")
  })
})

describe("statusOf", () => {
  it("needs a look when the account couldn't be read", () => {
    expect(statusOf(Result.fail(new Error("down")), accountStatus).tone).toBe(
      "attention"
    )
  })
})
