import { it } from "@effect/vitest"
import { OrgScope, type OrgRole } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import * as Layer from "effect/Layer"
import { describe, expect } from "vitest"

import { databaseLayer } from "../../test/database"
import { orgScope } from "../access/testing"
import * as OrgStorage from "./OrgStorage"
import * as S3Storage from "./S3Storage"
import * as SecretCrypto from "./SecretCrypto"

describe("maskAccessKeyId", () => {
  it("masks a short key entirely", () => {
    expect(OrgStorage.maskAccessKeyId("abc")).toBe("***")
  })
})

const checkedAt = DateTime.toDate(DateTime.makeUnsafe("2026-09-24T10:00:00Z"))

const row = {
  endpoint: "https://storage.example.test",
  bucket: "private-bucket",
  region: "auto",
  keyPrefix: "private-prefix",
  forcePathStyle: true,
  accessKeyId: "AKIA00001234",
  status: "active",
  connectedAt: checkedAt,
  lastCheckedAt: checkedAt,
  lastCheckError: "private upstream details"
}

const storageLayer = OrgStorage.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      databaseLayer(() =>
        Effect.succeed([
          [
            row.endpoint,
            row.bucket,
            row.region,
            row.keyPrefix,
            row.forcePathStyle,
            row.accessKeyId,
            row.status,
            row.connectedAt.toISOString(),
            row.lastCheckedAt.toISOString(),
            row.lastCheckError
          ]
        ])
      ),
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make(() => Effect.die(new Error("Unexpected HTTP request")))
      ),
      Layer.mock(S3Storage.S3Storage, {}),
      Layer.mock(SecretCrypto.SecretCrypto, {})
    )
  )
)

const as = (role: OrgRole) => Effect.provideService(OrgScope, orgScope(role))

describe("OrgStorage", () => {
  it.effect("shows the connection details to people who manage storage", () =>
    Effect.gen(function* () {
      const storage = yield* OrgStorage.OrgStorage
      const status = yield* storage.getStatus().pipe(as("admin"))
      expect(status).toMatchObject({
        status: "active",
        bucket: "private-bucket",
        accessKeyIdMasked: "********1234",
        lastCheckError: "private upstream details"
      })
    }).pipe(Effect.provide(storageLayer))
  )

  it.effect(
    "tells everyone else only whether storage works, without its configuration",
    () =>
      Effect.gen(function* () {
        const storage = yield* OrgStorage.OrgStorage
        for (const role of ["member", "guest"] as const) {
          expect(yield* storage.getStatus().pipe(as(role))).toStrictEqual({
            status: "active",
            endpoint: null,
            bucket: null,
            region: null,
            keyPrefix: null,
            accessKeyIdMasked: null,
            forcePathStyle: true,
            connectedAt: checkedAt,
            lastCheckedAt: checkedAt,
            lastCheckError: null
          })
        }
      }).pipe(Effect.provide(storageLayer))
  )
})
