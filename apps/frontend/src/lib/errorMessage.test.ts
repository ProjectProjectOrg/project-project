import { Forbidden, NotFound, StatusChangeRejected } from "@pp/shared"
import { HttpClientError, TransportError } from "effect/http/HttpClientError"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import { describe, expect, it } from "vitest"

import {
  oauthConsentErrorMessage,
  statusSaveErrorMessage
} from "./errorMessage"

describe("statusSaveErrorMessage", () => {
  it("falls back for a status rejection without its own message", () => {
    expect(
      statusSaveErrorMessage(
        new StatusChangeRejected({ kind: "builtin_phase" })
      )
    ).toBe("Couldn't add this status. Try again.")
  })

  it("falls back for non-conflict errors", () => {
    expect(statusSaveErrorMessage(new Forbidden())).toBe(
      "Couldn't add this status. Try again."
    )
    expect(statusSaveErrorMessage(new NotFound())).toBe(
      "Couldn't add this status. Try again."
    )
  })
})

describe("oauthConsentErrorMessage", () => {
  it("gives recovery instructions without exposing unexpected errors", () => {
    expect(
      oauthConsentErrorMessage(
        new HttpClientError({
          reason: new TransportError({
            request: HttpClientRequest.post("/api/oauthApplications/consent"),
            description: "private failure"
          })
        })
      )
    ).toBe(
      "Couldn’t complete authorization. Try again. If it keeps failing, start a new connection from your agent."
    )
  })
})
